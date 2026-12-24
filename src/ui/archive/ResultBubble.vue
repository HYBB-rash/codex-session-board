<template>
<aside ref="toast" class="board-surface recent-surface recent-bubble"
       :popover="floating ? 'manual' : undefined"
       @pointerenter="pause" @pointerleave="resume" @focusin="pause" @focusout="resume"
       @keydown.esc.stop.prevent="dismiss">
    <div :role="floating ? 'alert' : undefined">
        <strong v-if="heading">{{ heading }}</strong>
        <p v-if="title">{{ title }}</p>
        <p v-if="message" class="recent-reason">{{ displayDiagnostic(readText(message)) }}</p>
    </div>
    <div class="recent-heading">
        <slot />
        <button type="button" class="quiet" @click="dismiss">{{ common("close") }}</button>
    </div>
</aside>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef } from "vue";
import { common } from "../../i18n/common";
import { type LiveText, readText} from "../../i18n/core";
import { displayDiagnostic } from "../../i18n/diagnostics";

const { heading, title, message, duration, floating } = defineProps<{
    heading?: string;
    title?: string;
    message: LiveText;
    duration: number;
    floating?: boolean;
}>();
const emit = defineEmits<{ dismiss: [focused: boolean] }>();
const toast = useTemplateRef("toast");
let remaining = duration;
let started = 0;
let timer: number | undefined;

function dismiss() {
    emit("dismiss", toast.value?.matches(":focus-within") === true);
}

function pause() {
    if (timer === undefined) return;
    window.clearTimeout(timer);
    timer = undefined;
    remaining = Math.max(0, remaining - (performance.now() - started));
}

function resume() {
    queueMicrotask(() => {
        if (!remaining || timer !== undefined || !toast.value ||
            toast.value.matches(":hover, :focus-within")) return;
        started = performance.now();
        timer = window.setTimeout(dismiss, remaining);
    });
}

onMounted(() => {
    if (floating) toast.value?.showPopover();
    resume();
});
onBeforeUnmount(pause);
</script>
