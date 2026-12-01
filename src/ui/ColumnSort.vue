<template>
<button
    ref="trigger"
    type="button"
    class="column-sort"
    aria-haspopup="menu"
    :aria-expanded="expanded"
    :aria-controls="`sort-${state}`"
    :aria-label="`${label}排序，按更新时间${labels[preference.direction]}`"
    title="按会话更新时间排列；点击选择顺序，拖入本列后也遵循此顺序"
    :value="preference.direction"
    :disabled="disabled || submitting"
    @click="expanded ? close() : open()"
    @keydown.up.prevent="open"
    @keydown.down.prevent="open">
    <span class="sort-label">更新 {{ preference.direction === "asc" ? "↑" : "↓" }}</span><span class="sort-caret" aria-hidden="true">▾</span>
</button>
<div
    ref="menu"
    :id="`sort-${state}`"
    popover="auto"
    role="menu"
    class="sort-menu"
    :aria-label="`${label}排序`"
    @beforetoggle="toggle"
    @keydown="navigate"
    @focusout="focusOut">
    <div class="sort-menu-title">按更新时间</div>
    <button
        v-for="direction in directions"
        :key="direction"
        ref="options"
        type="button"
        class="sort-option"
        tabindex="-1"
        role="menuitemradio"
        :data-direction="direction"
        :aria-checked="direction === preference.direction"
        @click="choose(direction)">
        {{ labels[direction] }}
    </button>
</div>
</template>

<script setup lang="ts">
import { nextTick, ref, useTemplateRef } from "vue";
import type { SortPreference } from "../extensions/archive.js";
import { dismissMenu, menuOptionIndex, usePositionedMenu } from "./shared/menu-position";
import type { Direction, SortMenuProps } from "./sorting";

const props = defineProps<SortMenuProps>();
const trigger = useTemplateRef<HTMLButtonElement>("trigger");
const menu = useTemplateRef<HTMLDivElement>("menu");
const options = useTemplateRef<HTMLButtonElement[]>("options");
const directions: Direction[] = ["desc", "asc"];
const labels = { desc: "新的在前", asc: "旧的在前" };
const { expanded, toggle, show, close } = usePositionedMenu(trigger, menu);
const submitting = ref(false);
let openedPreference: SortPreference | undefined;
const active = () =>
    (trigger.value?.getRootNode() as Document | ShadowRoot | undefined)?.activeElement;

function focusOption(direction: Direction) {
    options.value
        ?.find((option) => option.getAttribute("data-direction") === direction)
        ?.focus({ preventScroll: true });
}

function open() {
    if (expanded.value || props.disabled || !props.canChange() || !menu.value) return;
    openedPreference = { ...props.preference };
    show();
    focusOption(openedPreference.direction);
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

function navigate(event: KeyboardEvent) {
    if (dismissMenu(event, close)) return;
    const current = active()?.getAttribute("data-direction");
    const index = directions.findIndex((direction) => direction === current);
    const key = event.key === "ArrowUp" ? "ArrowDown" : event.key;
    const next = menuOptionIndex(key, index, directions.length);
    if (next === undefined) return;
    event.preventDefault();
    const direction = directions[next];
    if (direction) focusOption(direction);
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
