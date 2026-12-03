<template>
<label v-if="model?.hostTaskState" class="task-view">
    <span>任务分区</span>
    <select ref="viewSelector" v-model="view">
        <option value="enhancer">全部任务</option>
        <option value="native">原生分区</option>
    </select>
</label>
<div v-if="model?.hostTaskState" v-show="showEnhancer" :key="model.accountScope" class="tasks">
    <div class="task-tools">
        <button id="board-expand" type="button" aria-label="展开会话看板" title="展开会话看板"
                @click="expand($event.currentTarget as HTMLElement)">›</button>
    </div>
    <p v-if="message" class="task-hint task-error" role="alert">{{ message }}</p>
    <p
        v-for="host in model.health.unsupportedRemoteHosts"
        :key="host.hostId"
        class="task-hint"
        role="status">
        {{ host.hostLabel }} · {{ host.reason }}
    </p>
    <details
        v-for="group in groups"
        :key="group.state"
        class="task-group"
        :open="group.state !== ''"
        :data-task-state="group.state"
        :data-drop-target="destination === group.state || undefined"
        @dragover="dragOver(group.state, $event)"
        @dragleave="dragLeave(group.state, $event)"
        @drop="drop(group.state, $event)">
        <summary class="task-disclosure">{{ group.label }}</summary>
        <p v-if="!group.sessions.length" class="task-hint">暂无任务</p>
        <ul v-else class="task-list">
            <li v-for="card in group.sessions" :key="card.id" data-side-chat-host>
                <div class="task-row">
                    <button
                        class="task-title"
                        type="button"
                        data-side-chat-focus
                        :data-task-id="card.id"
                        :aria-current="currentTaskId === card.id ? 'page' : undefined"
                        :draggable="canStart(card)"
                        :disabled="!card.canOpen"
                        :title="card.title"
                        @dragstart="startDrag(card, $event)"
                        @dragend="endDrag()"
                        @click="open(card.id)">
                        {{ card.title }}
                    </button>
                    <span
                        v-if="card.remote"
                        class="task-remote"
                        role="img"
                        :title="card.hostLabel || '远程主机'"
                        :aria-label="card.hostLabel || '远程主机'"></span>
                </div>
                <SideChatActivity v-if="card.sideChatActivity" :activity="card.sideChatActivity" />
                <p v-if="card.presence === 'cachedUnknown'" class="task-hint">{{ cachedLabel(card) }}</p>
            </li>
        </ul>
    </details>
</div>
<div class="task-editor"><SessionEditor :key="model?.accountScope ?? ''" ref="editor" /></div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, type Ref, ref, shallowRef, useTemplateRef, watch } from "vue";
import { errorText } from "../../../error-text";
import type { MainConversation } from "../../../extensions/desktop/main-conversation";
import { visibleStates } from "../../../extensions/placement";
import type { BoardService } from "../../../extensions/service";
import { confirmedSessionState, type EditorPorts, stateEdit } from "../../edit/edits";
import SessionEditor from "../../edit/SessionEditor.vue";
import type { BoardSession } from "../../session";
import { tryBrowserStorage } from "../../shared/browser-storage";
import SideChatActivity from "../../shared/card/SideChatActivity";
import { groupSessionColumns } from "../../sorting";

const { board, mainConversation, setEnhancerVisible, expand } = defineProps<{
    board: BoardService;
    mainConversation: Readonly<Ref<MainConversation | null>>;
    setEnhancerVisible: (visible: boolean) => void;
    expand: (origin: HTMLElement) => void;
}>();
const model = shallowRef<ReturnType<BoardService["snapshot"]>>();
const viewKey = "codex-enhancer:task-sidebar-view";
const savedView = tryBrowserStorage(() => localStorage.getItem(viewKey));
const view = ref<"enhancer" | "native">(savedView === "native" ? "native" : "enhancer");
const showEnhancer = computed(() => model.value?.hostTaskState === true && view.value === "enhancer");
const message = ref("");
const editor = useTemplateRef("editor");
const viewSelector = useTemplateRef("viewSelector");
const dragged = shallowRef<BoardSession>();
const destination = ref<string>();
const saving = shallowRef<BoardSession>();
const deferring = ref(false);
const taskStates = visibleStates("four");
let stop: (() => void) | undefined;
let opening = 0;

watch(view, (mode) => tryBrowserStorage(() => localStorage.setItem(viewKey, mode)));
watch(
    showEnhancer,
    (visible) => {
        if (!visible) endDrag();
        setEnhancerVisible(visible);
    },
    { flush: "post" },
);

const groups = computed(() => {
    const snapshot = model.value;
    if (!snapshot) return [];
    const sessions = snapshot.sessions.filter((session) => !session.archived);
    const { columns, unplaced } = groupSessionColumns(snapshot, sessions, true);
    return unplaced.length
        ? [...columns, { state: "", label: "未归列会话", sessions: unplaced }]
        : columns;
});

const currentTaskId = computed(() => {
    const target = mainConversation.value;
    const snapshot = model.value;
    if (!target || !snapshot || target.accountScope !== snapshot.accountScope) return;
    return snapshot.sessions.find((card) =>
        !card.archived && card.hostId === target.hostId && card.threadId === target.threadId,
    )?.id;
});

async function open(id: string) {
    const scope = model.value?.accountScope;
    const attempt = ++opening;
    message.value = "";
    try {
        await board.request("/api/open", { id });
    } catch (error) {
        if (scope && board.accountScope() === scope && attempt === opening && showEnhancer.value)
            message.value = errorText(error);
    }
}

function writable(card: BoardSession) {
    return !card.readOnly && !card.remote && !card.archived;
}

function canStart(card: BoardSession) {
    return writable(card) && !saving.value && !deferring.value;
}

function startDrag(card: BoardSession, event: DragEvent) {
    if (!canStart(card) || !event.dataTransfer) {
        event.preventDefault();
        return;
    }
    message.value = "";
    dragged.value = card;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-codex-enhancer-task", card.id);
}

function endDrag() {
    dragged.value = undefined;
    destination.value = undefined;
}

function accepts(card: BoardSession, state: string) {
    return (
        Object.hasOwn(taskStates, state) &&
        state !== card.state &&
        (state !== "deferred" || card.canDefer !== false)
    );
}

function dragOver(state: string, event: DragEvent) {
    const card = dragged.value;
    if (!card || !event.dataTransfer) return;
    destination.value = accepts(card, state) ? state : undefined;
    if (!destination.value) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
}

function dragLeave(state: string, event: DragEvent) {
    if (
        destination.value === state &&
        !(event.currentTarget as Element).contains(event.relatedTarget as Node | null)
    )
        destination.value = undefined;
}

function drop(state: string, event: DragEvent) {
    const card = dragged.value;
    if (!card) return;
    event.preventDefault();
    endDrag();
    if (!accepts(card, state) || !canStart(card)) return;
    if (state === "deferred") {
        if (!editor.value) return;
        deferring.value = true;
        void editor.value.open(card, taskStates, editorPorts, { fixedState: state });
        return;
    }
    void save(card, stateEdit(card, state)).catch((error) => {
        if (!sameAccount(card)) return;
        message.value = errorText(error);
        void board.refresh().catch(() => undefined);
    });
}

function sameAccount(card: BoardSession) {
    return model.value?.accountScope === card.accountScope;
}

function sidebarElement<ElementType extends HTMLElement>(selector: string) {
    const root = viewSelector.value?.getRootNode();
    return root instanceof ShadowRoot ? root.querySelector<ElementType>(selector) : undefined;
}

async function save(card: BoardSession, edit: ReturnType<typeof stateEdit>) {
    if (!sameAccount(card) || saving.value) throw new Error("当前无法保存，请刷新后重试。");
    saving.value = card;
    try {
        const receipt = await board.request("/api/state", edit);
        const confirmed = confirmedSessionState(board.snapshot(), card, receipt);
        if (confirmed.state !== edit.state)
            throw new Error("未能确认任务已移入目标分区，请刷新核对。");
        await nextTick();
        if (!sameAccount(card)) return;
        const group = sidebarElement<HTMLDetailsElement>(
            `[data-task-state="${CSS.escape(confirmed.state ?? "")}"]`,
        );
        if (group) group.open = true;
    } finally {
        if (saving.value === card) saving.value = undefined;
    }
}

function cachedLabel(card: BoardSession) {
    return card.taskStateConfirmedAt
        ? `离线，确认于 ${new Date(card.taskStateConfirmedAt * 1000).toLocaleString()}`
        : "离线，尚未确认";
}

const editorPorts: EditorPorts = {
    save,
    async refresh(card) {
        await board.refresh();
        const next = board.snapshot().sessions.find(({ id, accountScope }) =>
            id === card.id && accountScope === card.accountScope,
        );
        if (!next || !writable(next)) throw new Error("这条会话暂不可修改，请检查主机连接");
        return next;
    },
    closed(card) {
        deferring.value = false;
        if (!sameAccount(card)) return;
        const title = sidebarElement<HTMLButtonElement>(`[data-task-id="${CSS.escape(card.id)}"]`);
        (title?.closest("details[open]") ? title : viewSelector.value)?.focus();
    },
};

onMounted(() => {
    stop = board.subscribe((snapshot) => {
        if (model.value && model.value.accountScope !== snapshot.accountScope) {
            opening++;
            endDrag();
            deferring.value = false;
            saving.value = undefined;
            message.value = "";
        }
        model.value = snapshot;
    });
});
onUnmounted(() => {
    opening++;
    stop?.();
});
</script>
