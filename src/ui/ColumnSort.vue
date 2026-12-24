<template>
<button
    ref="trigger"
    type="button"
    class="dropdown-trigger column-sort"
    v-bind="triggerBindings(`sort-${state}`, open)"
    @keydown.enter="$event.repeat && $event.preventDefault()"
    :aria-label="description"
    :title="description"
    :data-sort-field="activeField" :value="preference.direction"
    :disabled="disabled || submitting">
    <span v-if="custom" class="sort-label" aria-hidden="true">{{ shortLabel }} {{ preference.direction === "asc" ? "↑" : "↓" }}</span>
    <BoardIcon name="more"/>
</button>
<RadioMenu
    :bindings="menuBindings"
    :id="`sort-${state}`"
    :label="columnText('menu', {state: label})"
    :title="recentReplySort ? columnText('direction') : columnText('by', {field: timeLabel})"
    :options="directions"
    :selected="preference.direction"
    :choose="choose">
    <RadioOptions
        v-if="recentReplySort"
        :title="columnText('field')"
        :options="fields"
        :selected="preference.field"
        :choose="chooseField"/>
</RadioMenu>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from "vue";
import { defaultSessionSort } from "../extensions/column-sort.js";
import { columnText } from "../i18n/columns";
import { BoardIcon } from "./browse/icon";
import { RadioMenu, RadioOptions, usePositionedMenu } from "./shared/positioned-menu";
import type { Direction, SortMenuProps, TimeField } from "./sorting";

const props = defineProps<SortMenuProps>();
const timeLabel = computed(() => columnText(props.preference.field));
const custom = computed(() => props.preference.field !== defaultSessionSort.field ||
    props.preference.direction !== defaultSessionSort.direction);
const activeField = computed(() => props.effectiveField ?? props.preference.field);
const shortLabel = computed(() => columnText(`${activeField.value}_short`));
const trigger = useTemplateRef<HTMLButtonElement>("trigger");
const description = computed(() => {
    const args = {state: props.label, field: columnText(activeField.value), order: columnText(props.preference.direction)};
    return activeField.value === props.preference.field ? columnText("order", args)
        : columnText("pending", {...args, pending: timeLabel.value});
});
const directions = computed(() => (["desc", "asc"] as const).map((id) => ({ id, direction: id, name: columnText(id) })));
const fields = computed(() => (["created_at", "recent_reply_at"] as const).map((id) => ({ id, name: columnText(id) })));
const { expanded, show, close, menuBindings, triggerBindings } =
    usePositionedMenu(trigger);
const submitting = ref(false);
let openedPreference: SortMenuProps["preference"] | undefined;
function open() {
    if (expanded.value || props.disabled || !props.canChange()) return;
    openedPreference = { ...props.preference };
    show(`[data-direction="${CSS.escape(openedPreference.direction)}"]`);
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
    min-height: 30px;
    font-size: 11px;
}
@media (any-pointer: coarse) {
    .column-sort {
        min-width: 44px;
        min-height: 44px;
        justify-content: center;
    }
}
</style>
