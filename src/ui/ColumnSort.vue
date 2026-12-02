<template>
<button
    ref="trigger"
    type="button"
    class="column-sort"
    v-bind="triggerBindings(`sort-${state}`, open, columnKeyboard)"
    :aria-label="`${label}排序，按${timeLabel}${labels[preference.direction]}`"
    :title="preference.field === effectiveField || !effectiveField
        ? `按${timeLabel}排列`
        : `正在读取最近对话更新，当前按${timeLabels[effectiveField]}排列`"
    :value="preference.direction"
    :disabled="disabled || submitting">
    <span class="sort-label">{{ shortLabel }} {{ preference.direction === "asc" ? "↑" : "↓" }}</span><span class="sort-caret" aria-hidden="true">▾</span>
</button>
<RadioMenu
    :bindings="bindings"
    :id="`sort-${state}`"
    :label="`${label}排序`"
    :title="recentReplySort ? '时间方向' : `按${timeLabel}`"
    :options="directions"
    :selected="preference.direction"
    :choose="choose">
    <RadioOptions
        v-if="recentReplySort"
        title="排序依据"
        :options="fields"
        :selected="preference.field"
        :choose="chooseField"/>
</RadioMenu>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, withKeys, withModifiers } from "vue";
import { RadioMenu, RadioOptions, usePositionedMenu } from "./shared/positioned-menu";
import { type Direction, type SortMenuProps, type TimeField, timeLabels } from "./sorting";

const props = defineProps<SortMenuProps>();
const timeLabel = computed(() => timeLabels[props.preference.field]);
const shortLabel = computed(() => ({ updated_at: "更新", created_at: "创建", recent_reply_at: "对话更新" })[props.preference.field]);
const trigger = useTemplateRef<HTMLButtonElement>("trigger");
const labels = { desc: "新的在前", asc: "旧的在前" };
const directions = (["desc", "asc"] as const).map((id) => ({ id, direction: id, name: labels[id] }));
const fields = (["created_at", "recent_reply_at"] as const).map((id) => ({ id, name: timeLabels[id] }));
const { expanded, show, close, navigate, menu, menuBindings, triggerBindings } =
    usePositionedMenu(trigger);
const submitting = ref(false);
let openedPreference: SortMenuProps["preference"] | undefined;
const active = () =>
    (trigger.value?.getRootNode() as Document | ShadowRoot | undefined)?.activeElement;
const columnKeyboard = withKeys(withModifiers(open, ["prevent"]), ["up", "down"]);
const bindings = {
    ...menuBindings,
    onKeydown: (event: KeyboardEvent) =>
        navigate(event, active() ?? null, event.key === "ArrowUp" ? "ArrowDown" : event.key),
    onFocusout: focusOut,
};

function open() {
    if (expanded.value || props.disabled || !props.canChange() || !menu.value) return;
    openedPreference = { ...props.preference };
    show(`[data-direction="${CSS.escape(openedPreference.direction)}"]`);
}

function focusOut(event: FocusEvent) {
    const next = event.relatedTarget;
    if (next instanceof Node && (menu.value?.contains(next) || next === trigger.value)) return;
    queueMicrotask(() => {
        const current = active();
        if (expanded.value && !menu.value?.contains(current ?? null) && current !== trigger.value)
            menu.value?.hidePopover();
    });
}

function choose(direction: Direction) {
    return save({ direction });
}

function chooseField(field: TimeField) {
    return save({ field });
}

async function save(change: Partial<Pick<SortMenuProps["preference"], "field" | "direction">>) {
    close();
    if (!openedPreference || submitting.value || !props.canChange()) return;
    const next = { ...openedPreference, ...change };
    if (next.direction === openedPreference.direction && next.field === openedPreference.field) return;
    submitting.value = true;
    try {
        await props.save(props.state, next);
    } finally {
        submitting.value = false;
        await nextTick();
        if (document.activeElement === document.body) trigger.value?.focus({ preventScroll: true });
    }
}
</script>

<style scoped>
.column-sort {
    padding: 3px 6px;
    font-size: 11px;
}
</style>
