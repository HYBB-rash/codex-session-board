<template>
<button type="button" id="archive-history-open" class="quiet" @click="showHistory">
    已归档会话
</button>
<dialog ref="dialog" class="archive-history" aria-labelledby="archive-history-title" @close="closed">
    <header class="archive-heading">
        <h2 id="archive-history-title">{{ reading?.session.title ?? "已归档会话" }}</h2>
        <button type="button" class="quiet" data-side-chat-fallback @click="dialog?.close()">关闭</button>
    </header>
    <p class="feedback archive-feedback" role="status">{{ message }}</p>
    <template v-if="reading">
        <button type="button" class="quiet" data-side-chat-fallback @click="back">返回已归档会话</button>
        <SideChatActivity v-if="selectedActivity" :activity="selectedActivity" />
        <p v-if="reading.loading" role="status">正在读取会话…</p>
        <p v-else-if="reading.turns && !reading.turns.some((turn) => turn.messages.length)">此会话没有文本记录。</p>
        <div v-else class="archive-transcript">
            <div v-for="turn in reading.turns" :key="turn.id">
                <section v-for="item in turn.messages" :key="item.id">
                    <strong>{{ item.role === "userMessage" ? "你" : "Codex" }}</strong>
                    <div>{{ item.text }}</div>
                </section>
            </div>
        </div>
    </template>
    <template v-else>
        <input v-model="query" type="search" placeholder="搜索标题、主机或项目" aria-label="搜索已归档会话">
        <p v-if="!matches.length">{{ loadingArchive ? "正在读取归档会话…" : query ? "没有匹配的会话。" : "暂无已归档会话。" }}</p>
        <ul v-else class="archive-entries">
            <li v-for="session in matches" :key="session.id" :data-archive-id="session.id" data-side-chat-host>
                <div>
                    <strong>{{ session.title }}</strong>
                    <SideChatActivity v-if="session.sideChatActivity" :activity="session.sideChatActivity" />
                    <div class="meta">{{ session.cloudSource ? cloudSourceLabels[session.cloudSource] : session.hostLabel }} · {{ project(session) || session.cwd || "默认工作区" }}</div>
                    <div class="meta">
                        {{ session.archivedAt ? `归档于 ${date(session.archivedAt)}` : "归档时间未知" }}
                        <span v-if="session.checkedAt"> · 核对于 {{ date(session.checkedAt) }}</span>
                        <span v-if="session.cloudSource && session.presence === 'cachedUnknown'"> · 上次确认，云端待核对</span>
                        <span v-else-if="!session.canOpen"> · 上次确认，主机暂不可用</span>
                    </div>
                </div>
                <div class="archive-entry-actions">
                    <button type="button" class="row-action" data-side-chat-focus :disabled="!session.canOpen || busy(session)" @click="open(session)">
                        打开
                    </button>
                    <button type="button" class="row-action" :disabled="!session.canRestore || busy(session) || restoring.has(session.id)" @click="restoreArchive(session)">
                        {{ restoring.has(session.id) ? "恢复中…" : "恢复" }}
                    </button>
                </div>
            </li>
        </ul>
    </template>
</dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, shallowRef } from "vue";
import { withInFlight } from "../../runtime/requests.js";
import { type BoardSession, cloudSourceLabels } from "../session";
import SideChatActivity from "../shared/card/SideChatActivity";
import type { OpenCloudArchive } from "./controls";

interface HistoryTurn {
    id: string;
    messages: { id: string; role: string; text: string }[];
}

const props = defineProps<{
    sessions(): BoardSession[];
    loadCloud(): Promise<void> | undefined;
    busy(session: BoardSession): boolean;
    date(timestamp?: number): string;
    project(session: BoardSession): string | undefined;
    read(id: string): Promise<unknown>;
    openCloud: OpenCloudArchive;
    restore(session: BoardSession, inline: () => boolean): Promise<string | undefined>;
}>();
type Reading = { session: BoardSession; turns?: HistoryTurn[]; loading: boolean };
const dialog = ref<HTMLDialogElement>();
const query = ref("");
const reading = shallowRef<Reading>();
const loadingArchive = ref(false);
const message = ref("");
const restoring = reactive(new Set<string>());
let visit = 0;

const selectedActivity = computed(() => props.sessions().find((session) =>
    session.id === reading.value?.session.id && session.accountScope === reading.value?.session.accountScope,
)?.sideChatActivity);

const matches = computed(() => {
    const text = query.value.trim().toLowerCase();
    return props.sessions()
        .filter((session) => [session.title, session.hostLabel, props.project(session), session.cwd]
            .filter(Boolean).join(" ").toLowerCase().includes(text))
        .sort((left, right) => (right.archivedAt ?? right.checkedAt ?? 0) - (left.archivedAt ?? left.checkedAt ?? 0));
});

function back() {
    visit++;
    reading.value = undefined;
    message.value = "";
}

function closed() {
    if (!dialog.value?.open) back();
}

async function showHistory() {
    dialog.value?.showModal();
    if (loadingArchive.value) return;
    const loading = props.loadCloud();
    if (!loading) return;
    loadingArchive.value = true;
    try {
        await loading;
    } catch (error) {
        if (dialog.value?.open) message.value = error instanceof Error ? error.message : String(error);
    } finally {
        loadingArchive.value = false;
    }
}

function focusArchiveRow(history: HTMLDialogElement, id: string) {
    const row = history.querySelector<HTMLElement>(`[data-archive-id="${CSS.escape(id)}"]`);
    const target = row?.querySelector<HTMLElement>("button:enabled") ?? history.querySelector("input");
    target?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
    return Boolean(row);
}

async function viewCloudArchive(session: BoardSession) {
    const history = dialog.value;
    if (!history?.open) return;
    const scroll = history.scrollTop;
    back();
    history.close();
    let returned = false;
    function restoreFocus() {
        if (returned || !history?.isConnected) return;
        returned = true;
        if (!history.open) history.showModal();
        history.scrollTop = scroll;
        focusArchiveRow(history, session.id);
    }
    const opened = await props.openCloud(session.id, restoreFocus);
    if (opened !== true) restoreFocus();
    if (typeof opened === "string" && history.isConnected && history.open)
        message.value = opened;
}

async function open(session: BoardSession) {
    if (session.cloudSource) return viewCloudArchive(session);
    const current = reactive<Reading>({ session, loading: true });
    reading.value = current;
    message.value = "";
    try {
        const result = await props.read(session.id) as { turns: HistoryTurn[] };
        current.turns = result.turns;
    } catch (error) {
        if (reading.value === current)
            message.value = error instanceof Error ? error.message : String(error);
    } finally {
        current.loading = false;
    }
}

async function restoreArchive(session: BoardSession) {
    const { id } = session;
    if (restoring.has(id)) return;
    const opened = visit;
    const inline = () => visit === opened && dialog.value?.open === true;
    message.value = "";
    await withInFlight(restoring, id, async () => {
        const pending = props.restore(session, inline);
        await nextTick();
        if (inline()) dialog.value?.querySelector("input")?.focus({ preventScroll: true });
        const result = await pending;
        if (inline() && result) message.value = result;
    });
}

async function showSession(id: string) {
    back();
    query.value = "";
    dialog.value?.showModal();
    await nextTick();
    if (dialog.value?.open && !focusArchiveRow(dialog.value, id)) {
        message.value = "当前归档列表中没有此会话。";
    }
}

defineExpose({ showSession });
</script>
