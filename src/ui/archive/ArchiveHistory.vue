<template>
<button type="button" id="archive-history-open" class="quiet" :title="archiveText('history')" :aria-label="archiveText('history')" @click="showHistory">
    <BoardIcon name="archive" />
</button>
<dialog ref="dialog" class="archive-history" aria-labelledby="archive-history-title" @close="closed">
    <header class="archive-heading">
        <h2 id="archive-history-title">{{ reading ? sessionTitle(reading.session) : archiveText("history") }}</h2>
        <button type="button" class="quiet" data-side-chat-fallback @click="dialog?.close()">{{ common("close") }}</button>
    </header>
    <p class="feedback archive-feedback" role="status">{{ displayDiagnostic(readText(message)) }}</p>
    <template v-if="reading">
        <button ref="readerBack" type="button" class="quiet" data-side-chat-fallback @click="returnToHistory">返回已归档会话</button>
        <SideChatActivity v-if="selectedActivity" :activity="selectedActivity" />
        <p v-if="reading.loading" role="status">正在读取会话…</p>
        <p v-else-if="reading.turns && !reading.turns.some((turn) => turn.messages.length)">此会话没有文本记录。</p>
        <div v-else class="archive-transcript">
            <div v-for="turn in reading.turns" :key="turn.id">
                <section v-for="item in turn.messages" :key="item.id">
                    <strong>{{ item.role === "userMessage" ? "你" : readerAssistantLabel }}</strong>
                    <div>{{ item.text }}</div>
                </section>
            </div>
        </div>
    </template>
    <template v-else>
        <input v-model="query" type="search" :placeholder="archiveText('hint')" :aria-label="archiveText('search')">
        <p v-if="cloudStatus() === 'incomplete'" class="meta">Work 只显示客户端已加载的归档记录。</p>
        <p v-if="!matches.length">{{ emptyHistoryText }}</p>
        <ul v-else class="archive-entries">
            <li v-for="session in matches" :key="sessionVisitKey(session)" :data-archive-id="session.id" data-side-chat-host>
                <div>
                    <strong>{{ sessionTitle(session) }}</strong>
                    <SideChatActivity v-if="session.sideChatActivity" :activity="session.sideChatActivity" />
                    <div class="meta">{{ sessionHost(session) }} · {{ project(session) || session.cwd || scopeText("workspace") }}</div>
                    <div class="meta">
                        {{ archiveDate(session) }}
                        <span v-if="session.cloudSource && session.archivePending && session.archiveMessage"> · {{ session.archiveMessage }}</span>
                        <span v-if="session.checkedAt"> · 核对于 {{ date(session.checkedAt) }}</span>
                        <span v-if="session.cloudSource && session.presence === 'cachedUnknown'"> · 上次确认，客户端待核对</span>
                        <span v-else-if="session.cloudSource && !session.canOpen"> · 客户端尚未加载正文</span>
                        <span v-else-if="!session.canOpen"> · 上次确认，主机暂不可用</span>
                    </div>
                </div>
                <div class="archive-entry-actions">
                    <button type="button" class="row-action" data-action="open" data-side-chat-focus :disabled="!session.canOpen || busy(session)" @click="open(session)">
                        {{ archiveText("open") }}
                    </button>
                    <button type="button" class="row-action" data-action="restore" :disabled="!session.canRestore || busy(session) || restoring.has(sessionVisitKey(session))" @click="restoreArchive(session)">
                        {{ archiveText(restoring.has(sessionVisitKey(session)) ? "restoring" : "restore") }}
                    </button>
                </div>
            </li>
        </ul>
        <button v-if="cloudStatus() === 'more'" ref="moreButton" type="button" class="quiet"
                :disabled="loadingArchive" @click="readCloudPage(true)">
            {{ loadingArchive ? "正在读取 ChatGPT 归档…" : "加载更多 ChatGPT 归档" }}
        </button>
    </template>
</dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, watch } from "vue";
import type { ArchiveTranscript } from "../../extensions/archive-transcript.js";
import { archiveText } from "../../i18n/archive";
import { common } from "../../i18n/common";
import { type LiveText, readText } from "../../i18n/core";
import { displayDiagnostic } from "../../i18n/diagnostics";
import { scopeText } from "../../i18n/scope";
import { cloudDefaultTitle } from "../../i18n/wire/cloud";
import { withInFlight } from "../../runtime/requests.js";
import { BoardIcon } from "../browse/icon";
import type { CloudHistoryStatus } from "../controller";
import { type BoardSession, cloudSourceLabels, sessionHost, sessionTitle, sessionVisitKey } from "../session";
import { matchesSession } from "../session-changes";
import SideChatActivity from "../shared/card/SideChatActivity";
import type { ResultTarget } from "./recent-results";

const props = defineProps<{
    sessions(): BoardSession[];
    cloudStatus(): CloudHistoryStatus | undefined;
    loadCloud(next: boolean): Promise<unknown> | undefined;
    loadCloudEntry(id: string): Promise<unknown> | undefined;
    busy(session: BoardSession): boolean;
    date(timestamp?: number): string;
    project(session: BoardSession): string | undefined;
    projectSearch(session: BoardSession): readonly string[];
    read(id: string, signal: AbortSignal): Promise<unknown>;
    restore(session: BoardSession, inline: () => boolean): Promise<LiveText | undefined>;
}>();
type Reading = { request: AbortController; session: BoardSession; turns?: ArchiveTranscript["turns"]; loading: boolean; scroll: number };
const dialog = ref<HTMLDialogElement>();
const query = ref("");
const moreButton = ref<HTMLButtonElement>();
const readerBack = ref<HTMLButtonElement>();
const reading = shallowRef<Reading>();
const loadingArchive = ref(false);
const message = ref<LiveText>("");
const restoring = reactive(new Set<string>());
let visit = 0;

const selected = computed(() => {
    const current = reading.value;
    return current && props.sessions().find((session) => matchesSession(current.session, session));
});
const selectedActivity = computed(() => selected.value?.sideChatActivity);
watch(selected, (session) => {
    if (reading.value && !session?.canOpen) void returnToHistory();
}, { flush: "sync" });
onBeforeUnmount(back);
const readerAssistantLabel = computed(() => {
    const source = reading.value?.session.cloudSource;
    return source ? cloudSourceLabels[source] : "Codex";
});

const emptyHistoryText = computed(() => {
    const status = props.cloudStatus();
    if (loadingArchive.value || status === "loading") return "正在读取归档会话…";
    if (status === "more" || status === "incomplete")
        return query.value ? "已读取的归档会话中没有匹配结果。" : "已读取的记录中暂无归档会话。";
    return query.value ? "没有匹配的会话。" : "暂无已归档会话。";
});

function archiveDate(session: BoardSession) {
    if (session.archivedAt) return `归档于 ${props.date(session.archivedAt)}`;
    if (session.archiveConfirmedAt) return `确认归档于 ${props.date(session.archiveConfirmedAt)}`;
    return "归档时间未知";
}

function archiveSortTime(session: BoardSession) {
    return session.archivedAt ?? session.archiveConfirmedAt ??
        (session.cloudSource ? session.updatedAt ?? 0 : session.checkedAt ?? 0);
}

function searchTerms(session: BoardSession) {
    const terms = [session.title, session.hostLabel, ...props.projectSearch(session), session.cwd];
    if (session.titleMissing) {
        const key = session.title === cloudDefaultTitle.draft ? "newSession" : "unnamed";
        terms.push(...Object.values(common.catalog[key]));
    }
    if (session.cloudSource === "unknown") terms.push(...Object.values(common.catalog.unknownSource));
    else if (session.cloudSource) terms.push(cloudSourceLabels[session.cloudSource]);
    else if (session.hostId === "local" || !session.hostLabel) terms.push(...Object.values(scopeText.catalog.local));
    return terms.filter(Boolean).join(" ").toLowerCase();
}

const matches = computed(() => {
    const text = query.value.trim().toLowerCase();
    return props.sessions()
        .filter((session) => !text || searchTerms(session).includes(text))
        .sort((left, right) => archiveSortTime(right) - archiveSortTime(left));
});

function back() {
    visit++;
    reading.value?.request.abort();
    reading.value = undefined;
    message.value = "";
}

function closed() {
    if (!dialog.value?.open) back();
}

function showHistory() {
    dialog.value?.showModal();
    void readCloudPage(false);
}

watch(() => props.cloudStatus() !== undefined, (available) => {
    if (available && dialog.value?.open) void readCloudPage(false);
});

async function readCloudPage(next: boolean) {
    if (loadingArchive.value) return;
    const opened = visit;
    const searchOnComplete = next && moreButton.value?.matches(":focus");
    const loading = props.loadCloud(next);
    if (!loading) return;
    message.value = "";
    loadingArchive.value = true;
    try {
        await loading;
    } catch (error) {
        if (dialog.value?.open && visit === opened)
            message.value = error instanceof Error ? error.message : String(error);
    } finally {
        loadingArchive.value = false;
        if (searchOnComplete && visit === opened) await restoreSearchFocus();
    }
}

async function restoreSearchFocus() {
    await nextTick();
    const history = dialog.value;
    if (!history?.open || moreButton.value) return;
    const root = history.getRootNode() as Document | ShadowRoot;
    if (!history.contains(root.activeElement)) history.querySelector("input")?.focus();
}

function focusArchiveRow(history: HTMLDialogElement, id: string) {
    const row = history.querySelector<HTMLElement>(`[data-archive-id="${CSS.escape(id)}"]`);
    const target = row?.querySelector<HTMLElement>("button:enabled") ?? history.querySelector("input");
    target?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
    return Boolean(row);
}

async function open(session: BoardSession) {
    if (!props.sessions().some((row) => matchesSession(session, row) && row.canOpen)) return;
    reading.value?.request.abort();
    const request = new AbortController();
    const current = reactive<Reading>({ request, session, loading: true, scroll: dialog.value?.scrollTop ?? 0 });
    reading.value = current;
    message.value = "";
    void nextTick(() => {
        if (reading.value === current) readerBack.value?.focus();
    });
    try {
        const result = await props.read(session.id, request.signal) as ArchiveTranscript;
        if (reading.value === current && selected.value?.canOpen) current.turns = result.turns;
    } catch (error) {
        if (reading.value === current)
            message.value = error instanceof Error ? error.message : String(error);
    } finally {
        current.loading = false;
    }
}

async function returnToHistory() {
    const selected = reading.value;
    back();
    await nextTick();
    const history = dialog.value;
    if (!selected || !history?.open || reading.value) return;
    history.scrollTop = selected.scroll;
    focusArchiveRow(history, selected.session.id);
}

async function restoreArchive(session: BoardSession) {
    const key = sessionVisitKey(session);
    if (restoring.has(key) || !props.sessions().some((row) => matchesSession(session, row) && row.canRestore)) return;
    const opened = visit;
    const inline = () => visit === opened && dialog.value?.open === true;
    message.value = "";
    await withInFlight(restoring, key, async () => {
        const pending = props.restore(session, inline);
        await nextTick();
        if (inline()) dialog.value?.querySelector("input")?.focus({ preventScroll: true });
        const result = await pending;
        if (inline() && result) message.value = result;
    });
}

async function locateCloudEntry(history: HTMLDialogElement, id: string, pending: Promise<unknown>) {
    const opened = visit;
    const current = () => history.isConnected && history.open && visit === opened;
    const root = history.getRootNode() as Document | ShadowRoot;
    const search = history.querySelector("input");
    message.value = "正在从 App 读取归档会话…";
    try {
        const status = await pending;
        await nextTick();
        if (!current()) return;
        const listed = props.sessions().some((session) => session.id === id);
        if (listed) {
            if (search && root.activeElement === search && !query.value) focusArchiveRow(history, id);
            message.value = "";
        } else {
            message.value = status === "active"
                ? "App 显示此会话当前未归档。"
                : "当前归档列表中没有此会话。";
        }
    } catch (error) {
        if (current()) message.value = error instanceof Error ? error.message : String(error);
    }
}

async function showSession({ id, cloudSource }: ResultTarget) {
    back();
    query.value = "";
    dialog.value?.showModal();
    await nextTick();
    const history = dialog.value;
    if (!history?.open || focusArchiveRow(history, id)) return;
    const pending = cloudSource && props.loadCloudEntry(id);
    if (pending) await locateCloudEntry(history, id, pending);
    else message.value = "当前归档列表中没有此会话。";
}

defineExpose({ showSession });
</script>
