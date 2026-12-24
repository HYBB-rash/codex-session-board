<template>
<form class="sticky-paper sticky-sheet" :data-tone="tone" @submit.prevent="save" @keydown="shortcut">
    <textarea
        ref="input"
        id="defer-reason"
        v-model="display"
        maxlength="2000"
        :aria-label="voiceText('reason')"
        :placeholder="placeholder"
        :readonly="busy || changed || !!phase"
        :aria-describedby="message ? 'sticky-feedback' : undefined"
        @input="notice = undefined" />
    <div v-if="message" id="sticky-feedback" :data-voice-issue="typeof notice === 'string' ? notice : undefined" class="sticky-message" role="alert">{{ message }}</div>
    <div v-if="phase" class="sticky-actions" :data-voice-phase="phase">
        <span class="voice-state" :class="{ 'voice-recording': phase === 'recording' }" role="status">
            {{ voiceText(phase) }}<span v-if="phase === 'recording'" aria-hidden="true"> · {{ voiceText("seconds", { count: elapsed }) }}</span>
        </span>
        <button type="button" class="voice-cancel" :aria-label="voiceText('cancel')" @click="cancel">{{ common("cancel") }}</button>
        <button v-if="phase === 'polishing'" type="button" class="voice-skip" :aria-label="voiceText('skipLabel')" @click="skip">{{ voiceText("skip") }}</button>
        <button v-if="phase === 'recording'" type="button" class="voice-stop" @click="stop">{{ voiceText("stop") }}</button>
    </div>
    <div v-else class="sticky-actions">
        <button v-if="dictate" :key="grant?.number" type="button" class="voice-start" :aria-label="voiceText('start')"
                :title="voiceText('hint')" :disabled="busy || changed" @mousedown.prevent @click="start">
            <StickyMic />
        </button>
        <button id="cancel" type="button" :disabled="busy" @click="finish">{{ common("cancel") }}</button>
        <button id="save" type="submit" :disabled="busy || changed || tooLong">{{ voiceText("confirm") }}</button>
    </div>
</form>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from "vue";
import { common } from "../../i18n/common";
import { readText } from "../../i18n/core";
import { diagnosticText } from "../../i18n/diagnostics";
import { voiceIssue, voiceText } from "../../i18n/edit-voice";
import type { BoardSession } from "../session";
import { matchesSessionMove } from "../session-changes";
import { motionEnabled } from "../session-motion";
import { StickyMic } from "../shared/card/StickyMic";
import { stickyTone } from "../shared/card/sticky-color";
import { stickyPrompt } from "../shared/card/sticky-prompts";
import { reasonDraft } from "./drafts";
import type { EditorPorts } from "./edits";
import { useStickyVoice } from "./sticky-voice";
import type { VoiceNotice } from "./voice-session";

const props = defineProps<{ card: BoardSession; ports: EditorPorts["reason"] }>();
const emit = defineEmits<{ busy: [value: boolean]; close: [] }>();
const input = ref<HTMLTextAreaElement>();
const { card, ports } = props;
const placeholder = computed(() => stickyPrompt(card));
const original = card.deferReason ?? "";
const draft = reasonDraft(card);
const text = ref(draft ?? original);
const busy = ref(false);
const notice = ref<VoiceNotice>(draft === undefined ? undefined : "restored");
const changed = computed(() => !busy.value && !matchesSessionMove(card, ports.current(card)));
const grant = computed(() => ports.dictate(card));
const { polish } = ports;
const { phase, display, dictate, start, stop, skip, cancel, elapsed } = useStickyVoice(
    input,
    text,
    notice,
    computed(() => grant.value?.run),
    computed(() => busy.value || changed.value),
    polish && ((transcript, signal) => polish(card, transcript, text.value, signal)),
);
const tooLong = computed(() => text.value.length > 2000);
const message = computed(() => {
    if (changed.value) return voiceText("changed");
    if (phase.value) return "";
    if (tooLong.value) return voiceText("tooLong");
    const feedback = notice.value;
    if (!feedback) return "";
    return typeof feedback === "string" ? voiceIssue(feedback) : feedback();
});
const source = ports.paper(card);
const tone = source ? stickyTone(source) : 0;
let animation: Animation | undefined;
let retired = false;
let closing = false;

function animate(back: boolean) {
    animation?.cancel();
    const anchor = ports.paper(card);
    const dialog = input.value?.closest("dialog");
    if (!dialog || !motionEnabled()) return;
    const box = dialog.getBoundingClientRect();
    const target = anchor?.getBoundingClientRect();
    const origin = { opacity: 0, transform: "scale(.96)" };
    if (target?.height && target.bottom > 0 && target.top < innerHeight &&
        target.right > 0 && target.left < innerWidth) {
        const x = target.left - box.left + (target.width - box.width) / 2;
        const y = target.top - box.top + (target.height - box.height) / 2;
        origin.transform = `translate(${x}px, ${y}px) scale(${target.width / box.width}, ${target.height / box.height})`;
        origin.opacity = 0.7;
    }
    const center = { transform: "none", opacity: 1 };
    animation = dialog.animate(back ? [center, origin] : [origin, center], {
        duration: back ? 200 : 260,
        easing: "cubic-bezier(.2,.75,.25,1)",
        fill: back ? "forwards" : "none",
    });
    return animation.finished.catch(() => undefined);
}

function reveal() {
    source?.setAttribute("data-lifted", "");
    input.value?.focus({ preventScroll: true });
    animate(false);
}

function lock(value: boolean) {
    busy.value = value;
    emit("busy", value);
}

async function finish() {
    if (closing || retired) return;
    closing = true;
    lock(true);
    await nextTick();
    await animate(true);
    if (retired) return;
    reasonDraft(card, null);
    emit("close");
}

function requestClose() {
    if (phase.value) return cancel();
    if (busy.value) return;
    if (text.value === original) return void finish();
    notice.value = "dirty";
    input.value?.focus();
}

async function save() {
    if (busy.value || changed.value || phase.value || tooLong.value) return;
    const reason = text.value.trim();
    if (reason === original.trim()) return finish();
    lock(true);
    notice.value = undefined;
    try {
        await ports.save(card, reason);
        if (!retired) await finish();
    } catch (error) {
        if (retired) return;
        lock(false);
        const detail = diagnosticText(error);
        notice.value = () => readText(detail);
        input.value?.focus();
    }
}

function shortcut(event: KeyboardEvent) {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        void save();
    }
}

onBeforeUnmount(() => {
    retired = true;
    animation?.cancel();
    source?.removeAttribute("data-lifted");
    if (!closing && text.value !== original) reasonDraft(card, text.value);
});
defineExpose({ reveal, requestClose });
</script>
