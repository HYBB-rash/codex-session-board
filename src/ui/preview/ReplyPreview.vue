<template>
<div id="reply-scrim" aria-hidden="true" :hidden="!reading"></div>
<aside
    id="reply-reader"
    class="board-surface"
    ref="reader"
    aria-labelledby="reply-title"
    :hidden="!reading"
    :style="{ '--reply-board-top': top }">
    <header class="reply-heading">
        <div class="reply-label">
            <span>回复预览</span><button id="reply-close" class="quiet" type="button" @click="close()">关闭</button>
        </div>
        <h2 id="reply-title" :title="reading?.session.title">{{ reading?.session.title }}</h2>
        <p id="reply-meta" :title="metadata">{{ metadata }}</p>
    </header>
    <div id="reply-state" class="wrap-row">
        <p id="reply-status" role="status" :class="{ error: view?.error }">
            {{ view?.message }}
        </p>
        <button id="reply-refresh" type="button" :hidden="!view?.action" @click="reading && void open(reading.session, true)">
            {{ view?.action }}
        </button>
    </div>
    <section
        id="reply-body"
        ref="body"
        aria-label="助手回复正文"
        :aria-busy="Boolean(reading && reading.reply === undefined)">
        <div id="reply-text" v-html="reading?.reply?.html || ''"></div>
    </section>
    <footer class="reply-actions">
        <button
            id="reply-open"
            class="primary"
            type="button"
            :disabled="!reading || reading.session.canOpen === false"
            @click="enterSession">
            进入原会话 ↗
        </button>
    </footer>
</aside>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, shallowRef } from "vue";
import type { previewReply } from "../../extensions/preview.js";
import { cardSelector, type PreviewSession, sessionDate } from "../session";

import { matchesSession } from "../session-changes";

interface PreviewDependencies {
    read(id: string, signal: AbortSignal): Promise<unknown>;
    openSession(id: string): Promise<boolean | undefined>;
    openLink(url: string): void;
    canDismiss(): boolean;
    canRead(session: PreviewSession): boolean;
}
const props = defineProps<{ dependencies: PreviewDependencies; root: ShadowRoot | Document }>();
type ReplyResult = Awaited<ReturnType<typeof previewReply>>;
interface Reading {
    session: PreviewSession;
    request: AbortController;
    observedTurnId: string | undefined;
    reply?: ReplyResult | null;
    newer?: boolean;
}
const reading = shallowRef<Reading>();
const reader = shallowRef<HTMLElement>();
const body = shallowRef<HTMLElement>();
const top = shallowRef("0px");
const lifetime = new AbortController();
const selectedId = computed(() => reading.value?.session.id);
const metadata = computed(() => {
    const session = reading.value?.session;
    return session ? `${session.hostLabel || "本机"} · ${sessionDate(session.updatedAt)}` : "";
});
const view = computed(() => {
    const current = reading.value;
    if (!current) return;
    const { reply, newer } = current;
    if (reply === undefined) return { message: "正在读取回复…" };
    if (reply === null)
        return { message: "读取回复失败。请重试或进入原会话核对。", action: "重试读取", error: true };
    if (newer)
        return {
            message: reply.turnId ? "新答复已完成 · 当前仍在阅读上一条" : "新答复已完成",
            action: "查看新答复",
        };
    if (!reply.turnId) return { message: "还没有完整回复" };
    return { message: reply.inProgress ? "上一条完整回复 · 当前轮次进行中" : "最近一条完整回复" };
});

function align() {
    const workspace = props.root.getElementById("board-workspace");
    if (workspace) top.value = `${workspace.getBoundingClientRect().top + 4}px`;
}
function update(sessions: PreviewSession[]) {
    const current = reading.value;
    if (!current) return;
    const next = sessions.find((session) => matchesSession(current.session, session));
    if (!next || next.canOpen === false) return close(false, true);
    current.session = next;
    checkNewReply(current);
}
function checkNewReply(current: Reading) {
    const latest = current.session.previewTurnId;
    if (
        current.reply &&
        latest &&
        latest !== current.reply.turnId &&
        latest !== current.observedTurnId
    )
        current.newer = true;
}
function validReply(value: unknown): value is ReplyResult {
    if (!value || typeof value !== "object") return false;
    const { inProgress, turnId, html } = value as Partial<Record<keyof ReplyResult, unknown>>;
    return (
        typeof inProgress === "boolean" &&
        ((turnId === null && html === null) ||
            (typeof turnId === "string" && typeof html === "string"))
    );
}
async function open(session: PreviewSession, focus = false) {
    if (!props.dependencies.canRead(session)) return;
    reading.value?.request.abort();
    const request = new AbortController();
    const current = reactive<Reading>({ session, observedTurnId: session.previewTurnId, request });
    reading.value = current;
    align();
    await nextTick();
    if (reading.value !== current) return;
    if (body.value) body.value.scrollTop = 0;
    if (focus)
        reader.value?.querySelector<HTMLElement>("#reply-close")?.focus({ preventScroll: true });
    try {
        const result = await props.dependencies.read(session.id, request.signal);
        if (reading.value !== current) return;
        current.reply = validReply(result) ? { ...result } : null;
        checkNewReply(current);
    } catch {
        if (reading.value === current) current.reply = null;
    }
}
function close(restoreFocus = false, withdrawn = false) {
    const current = reading.value;
    if (!current) return;
    const restore =
        restoreFocus ||
        reader.value?.contains(props.root.activeElement) ||
        document.activeElement === document.body;
    current.request.abort();
    reading.value = undefined;
    if (!restore) return;
    const title = props.root.querySelector<HTMLButtonElement>(
        `${cardSelector(current.session.id)} .card-title`,
    );
    const target =
        !withdrawn && title && !title.disabled && title.checkVisibility()
            ? title
            : props.root.getElementById("project-filter");
    target?.focus({ preventScroll: true });
}
async function enterSession() {
    const current = reading.value;
    if (
        current &&
        (await props.dependencies.openSession(current.session.id)) &&
        reading.value === current
    )
        close();
}
let pointerStartedInside = false;
function pointerDown(event: PointerEvent) {
    pointerStartedInside = Boolean(
        event.target instanceof Node && reader.value?.contains(event.target),
    );
}
function outsideClick(event: MouseEvent) {
    if (
        !reading.value ||
        !props.dependencies.canDismiss() ||
        (event.detail > 0 && pointerStartedInside)
    )
        return;
    if (
        event.target instanceof Element &&
        !event.target.closest(
            "#reply-reader,.card,button,a,input,select,textarea,label,summary,dialog,[popover]",
        )
    )
        close();
}
function dismissOnEscape(event: KeyboardEvent) {
    if (
        event.key !== "Escape" ||
        !reading.value ||
        props.root.querySelector("dialog[open],.dropdown-panel:popover-open")
    )
        return;
    event.preventDefault();
    close(true);
}
function openLink(event: MouseEvent) {
    const link =
        event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
    if (!link) return;
    event.preventDefault();
    props.dependencies.openLink(link.href);
}
onMounted(() => {
    const { signal } = lifetime;
    window.addEventListener("resize", align, { signal });
    props.root.addEventListener("pointerdown", pointerDown as EventListener, { capture: true, signal });
    props.root.addEventListener("click", outsideClick as EventListener, { signal });
    props.root.addEventListener("keydown", dismissOnEscape as EventListener, { signal });
    if (body.value) body.value.tabIndex = 0;
    body.value?.addEventListener("click", openLink, { signal });
});
onBeforeUnmount(() => {
    reading.value?.request.abort();
    reading.value = undefined;
    lifetime.abort();
});
defineExpose({ selectedId, open, update });
</script>
