<template>
<form class="sticky-paper sticky-sheet" :data-tone="tone" @submit.prevent="save" @keydown="shortcut">
    <textarea
        ref="input"
        id="defer-reason"
        v-model="text"
        maxlength="2000"
        aria-label="搁置原因"
        :placeholder="placeholder"
        :readonly="busy || changed"
        :aria-describedby="message ? 'sticky-feedback' : undefined"
        @input="notice = ''" />
    <div v-if="message" id="sticky-feedback" class="sticky-message" role="alert">{{ message }}</div>
    <div class="sticky-actions">
        <button id="cancel" type="button" :disabled="busy" @click="finish">取消</button>
        <button id="save" type="submit" :disabled="busy || changed">确认</button>
    </div>
</form>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from "vue";
import { errorText } from "../../error-text";
import type { BoardSession } from "../session";
import { matchesSessionMove } from "../session-changes";
import { motionEnabled } from "../session-motion";
import { stickyTone } from "../shared/card/sticky-color";
import { stickyPrompt } from "../shared/card/sticky-prompts";
import { reasonDraft } from "./drafts";
import type { EditorPorts } from "./edits";

const props = defineProps<{ card: BoardSession; ports: EditorPorts["reason"] }>();
const emit = defineEmits<{ busy: [value: boolean]; close: [] }>();
const input = ref<HTMLTextAreaElement>();
const { card, ports } = props;
const placeholder = stickyPrompt(card);
const original = card.deferReason ?? "";
const draft = reasonDraft(card);
const text = ref(draft ?? original);
const busy = ref(false);
const notice = ref(draft === undefined ? "" : "已恢复未保存的便签，请核对。");
const changed = computed(() => !busy.value && !matchesSessionMove(card, ports.current(card)));
const message = computed(() => changed.value ? "原搁置已变化。可复制文字，关闭后重新核对。" : notice.value);
const source = ports.button(card);
const tone = source ? stickyTone(source) : 0;
let animation: Animation | undefined;
let retired = false;
let closing = false;

function animate(back: boolean) {
    animation?.cancel();
    const anchor = ports.button(card);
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
    if (busy.value) return;
    if (text.value === original) return void finish();
    notice.value = "修改尚未保存，请确认或取消。";
    input.value?.focus();
}

async function save() {
    if (busy.value || changed.value) return;
    const reason = text.value.trim();
    if (reason === original.trim()) return finish();
    lock(true);
    notice.value = "";
    try {
        await ports.save(card, reason);
        if (!retired) await finish();
    } catch (error) {
        if (retired) return;
        lock(false);
        notice.value = errorText(error);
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
