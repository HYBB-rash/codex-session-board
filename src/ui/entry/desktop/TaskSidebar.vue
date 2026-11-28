<template>
<label v-if="model?.hostTaskState" class="task-view">
    <span>任务分区</span>
    <select v-model="view">
        <option value="enhancer">全部任务</option>
        <option value="native">原生分区</option>
    </select>
</label>
<div v-if="model?.hostTaskState" v-show="showEnhancer" :key="model.accountScope" class="tasks">
    <p
        v-for="host in model.health.unsupportedRemoteHosts"
        :key="host.hostId"
        class="task-hint"
        role="status">
        {{ host.hostLabel }} · {{ host.reason }}
    </p>
    <details v-for="group in groups" :key="group.state" class="task-group" :open="group.state !== ''">
        <summary class="task-disclosure">{{ group.label }}</summary>
        <p v-if="!group.rows.length" class="task-hint">暂无任务</p>
        <ul v-else class="task-list">
            <li v-for="card in group.rows" :key="card.id" data-side-chat-host>
                <div class="task-row">
                    <button
                        class="task-title"
                        type="button"
                        data-side-chat-focus
                        :disabled="!card.canOpen"
                        :title="card.title"
                        @click="open(card.id)">
                        {{ card.title }}
                    </button>
                    <span
                        v-if="card.remote"
                        class="task-remote"
                        role="img"
                        :title="card.hostLabel || '远程主机'"
                        :aria-label="card.hostLabel || '远程主机'"></span>
                    <button
                        v-if="!card.readOnly"
                        class="task-edit"
                        type="button"
                        title="调整任务"
                        :data-task-edit="card.id"
                        :aria-label="`调整 ${card.title}`"
                        @click="edit(card, $event)">
                        <span aria-hidden="true">⋯</span>
                    </button>
                </div>
                <SideChatActivity v-if="card.sideChatActivity" :activity="card.sideChatActivity" />
                <p v-if="card.presence === 'cachedUnknown'" class="task-hint">{{ cachedLabel(card) }}</p>
            </li>
        </ul>
    </details>
    <p v-if="message" class="task-hint" role="alert">{{ message }}</p>
</div>
<div ref="editorHost" class="task-editor"></div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import type { BoardService } from "../../../extensions/service";
import { mountCardEditor } from "../../edit/mount";
import type { BoardSession } from "../../session";
import SideChatActivity from "../../shared/card/SideChatActivity";
import { sortColumn } from "../../sorting";

const { board, setEnhancerVisible } = defineProps<{
    board: BoardService;
    setEnhancerVisible: (visible: boolean) => void;
}>();
const model = shallowRef<ReturnType<BoardService["snapshot"]>>();
const viewKey = "codex-enhancer:task-sidebar-view";
const view = ref(readView());
const showEnhancer = computed(() => model.value?.hostTaskState === true && view.value === "enhancer");
const message = ref("");
const editorHost = ref<HTMLElement>();
let editor: ReturnType<typeof mountCardEditor> | undefined;
let trigger: HTMLElement | undefined;
let stop: (() => void) | undefined;

function readView(): "enhancer" | "native" {
    try {
        return localStorage.getItem(viewKey) === "native" ? "native" : "enhancer";
    } catch {
        return "enhancer";
    }
}

watch(view, (mode) => {
    try {
        localStorage.setItem(viewKey, mode);
    } catch {
        return;
    }
});
watch(showEnhancer, setEnhancerVisible, { flush: "post" });

const groups = computed(() => {
    const snapshot = model.value;
    if (!snapshot) return [];
    const sessions = snapshot.sessions.filter((session) => !session.archived);
    const named = Object.entries(snapshot.states).map(([state, label]) => ({
        state,
        label,
        rows: sortColumn(state, sessions.filter((session) => session.state === state), snapshot.columnSorts).sessions,
    }));
    const unplaced = sessions.filter((session) => session.state === null);
    return unplaced.length
        ? [...named, { state: "", label: "未归列会话", rows: sortColumn(null, unplaced).sessions }]
        : named;
});

async function open(id: string) {
    message.value = "";
    try {
        await board.request("/api/open", { id });
    } catch (error) {
        message.value = error instanceof Error ? error.message : String(error);
    }
}

function edit(card: BoardSession, event: MouseEvent) {
    const snapshot = model.value;
    if (!snapshot) return;
    trigger = event.currentTarget as HTMLElement;
    editor?.open(card, snapshot.states);
}

function cachedLabel(card: BoardSession) {
    return card.taskStateConfirmedAt
        ? `离线，确认于 ${new Date(card.taskStateConfirmedAt * 1000).toLocaleString()}`
        : "离线，尚未确认";
}

function restoreFocus() {
    if (!trigger) return;
    if (trigger.isConnected) {
        trigger.focus();
        return;
    }
    const root = editorHost.value?.getRootNode() as ShadowRoot | undefined;
    root?.querySelector<HTMLSelectElement>(".task-view select")?.focus();
}

onMounted(() => {
    if (!editorHost.value) return;
    editor = mountCardEditor(editorHost.value, {
        async save(card, state, note, deferReason) {
            const { id, version, inputVersion, sectionVersion } = card;
            await board.request("/api/state", { id, state, note, deferReason, version, inputVersion, sectionVersion });
        },
        async refresh(card) {
            await board.refresh();
            const next = board.snapshot().sessions.find(({ id, accountScope }) =>
                id === card.id && accountScope === card.accountScope,
            );
            if (!next || next.readOnly) throw new Error("这条会话暂不可修改，请检查主机连接");
            return next;
        },
        closed: restoreFocus,
    });
    stop = board.subscribe((snapshot) => {
        if (model.value?.accountScope && model.value.accountScope !== snapshot.accountScope) {
            editorHost.value?.querySelector("dialog")?.close();
            message.value = "";
        }
        model.value = snapshot;
    });
});
onUnmounted(() => {
    stop?.();
    editor?.unmount();
});
</script>
