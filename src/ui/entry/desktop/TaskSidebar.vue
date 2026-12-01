<template>
<label v-if="model?.hostTaskState" class="task-view">
    <span>任务分区</span>
    <select ref="viewSelector" v-model="view">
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
        <p v-if="!group.sessions.length" class="task-hint">暂无任务</p>
        <ul v-else class="task-list">
            <li v-for="card in group.sessions" :key="card.id" data-side-chat-host>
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
<div class="task-editor"><SessionEditor ref="editor" /></div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { BoardService } from "../../../extensions/service";
import { type EditorPorts, stateEdit } from "../../edit/edits";
import SessionEditor from "../../edit/SessionEditor.vue";
import type { BoardSession } from "../../session";
import SideChatActivity from "../../shared/card/SideChatActivity";
import { groupSessionColumns } from "../../sorting";

const { board, setEnhancerVisible } = defineProps<{
    board: BoardService;
    setEnhancerVisible: (visible: boolean) => void;
}>();
const model = shallowRef<ReturnType<BoardService["snapshot"]>>();
const viewKey = "codex-enhancer:task-sidebar-view";
const view = ref(readView());
const showEnhancer = computed(() => model.value?.hostTaskState === true && view.value === "enhancer");
const message = ref("");
const editor = useTemplateRef("editor");
const viewSelector = useTemplateRef("viewSelector");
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
    const { columns, unplaced } = groupSessionColumns(snapshot, sessions, true);
    return unplaced.length
        ? [...columns, { state: "", label: "未归列会话", sessions: unplaced }]
        : columns;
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
    void editor.value?.open(card, snapshot.states, editorPorts);
}

function cachedLabel(card: BoardSession) {
    return card.taskStateConfirmedAt
        ? `离线，确认于 ${new Date(card.taskStateConfirmedAt * 1000).toLocaleString()}`
        : "离线，尚未确认";
}

const editorPorts: EditorPorts = {
    async save(card, state, note, deferReason) {
        await board.request("/api/state", stateEdit(card, state, note, deferReason));
    },
    async refresh(card) {
        await board.refresh();
        const next = board.snapshot().sessions.find(({ id, accountScope }) =>
            id === card.id && accountScope === card.accountScope,
        );
        if (!next || next.readOnly) throw new Error("这条会话暂不可修改，请检查主机连接");
        return next;
    },
    closed() {
        if (trigger) (trigger.isConnected ? trigger : viewSelector.value)?.focus();
    },
};

onMounted(() => {
    stop = board.subscribe((snapshot) => {
        if (model.value?.accountScope && model.value.accountScope !== snapshot.accountScope) {
            editor.value?.close();
            message.value = "";
        }
        model.value = snapshot;
    });
});
onUnmounted(() => {
    stop?.();
});
</script>
