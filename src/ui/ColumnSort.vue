<template>
<button
    ref="trigger"
    type="button"
    class="column-sort"
    v-bind="triggerBindings(`sort-${state}`, open, columnKeyboard)"
    :aria-label="`${label}排序，按${timeLabel}${labels[preference.direction]}`"
    :title="state === todoSortColumn
        ? '按 TODO 更新时间排列；点击选择顺序'
        : '按会话创建时间排列；点击选择顺序，拖入本列后也遵循此顺序'"
    :value="preference.direction"
    :disabled="disabled || submitting">
    <span class="sort-label">{{ state === todoSortColumn ? "更新" : "创建" }} {{ preference.direction === "asc" ? "↑" : "↓" }}</span><span class="sort-caret" aria-hidden="true">▾</span>
</button>
<RadioMenu
    :bindings="bindings"
    :id="`sort-${state}`"
    :label="`${label}排序`"
    :title="`按${timeLabel}`"
    :options="directions"
    :selected="preference.direction"
    :choose="choose"/>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, withKeys, withModifiers } from "vue";
import { todoSortColumn } from "../extensions/column-sort.js";
import { RadioMenu, usePositionedMenu } from "./shared/positioned-menu";
import type { Direction, SortMenuProps } from "./sorting";

const props = defineProps<SortMenuProps>();
const timeLabel = computed(() => props.state === todoSortColumn ? "更新时间" : "创建时间");
const trigger = useTemplateRef<HTMLButtonElement>("trigger");
const labels = { desc: "新的在前", asc: "旧的在前" };
const directions = (["desc", "asc"] as const).map((id) => ({ id, direction: id, name: labels[id] }));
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

async function choose(direction: Direction) {
    close();
    if (
        !openedPreference ||
        submitting.value ||
        !props.canChange() ||
        direction === props.preference.direction
    )
        return;
    submitting.value = true;
    try {
        await props.save(props.state, { ...openedPreference, direction });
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
