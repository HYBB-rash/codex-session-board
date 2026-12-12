<template>
<div v-if="model?.taskSidebar" ref="viewSelector" class="task-view">
    <span>任务分区</span>
    <Selection :key="model.accountScope" id="sidebar-view" label="任务分区" :options="views" :selected="view" @choose="view = $event" />
</div>
<div v-if="model?.taskSidebar" v-show="showEnhancer" :key="model.accountScope" class="tasks">
    <div class="task-tools">
        <Selection v-if="showEnhancer" id="sidebar-project-scope" label="侧栏项目范围" :options="projectOptions"
                   :selected="scope" :search="projectSearch" @choose="scope = $event" />
        <button id="board-expand" type="button" aria-label="展开会话看板" title="展开会话看板"
                @click="expand($event.currentTarget as HTMLElement)">›</button>
    </div>
    <p v-if="scope === 'follow' && followedProject === undefined" class="task-hint" role="status">
        当前会话的项目待确认，暂显示全部。
    </p>
    <p v-if="cloudRecovering" class="task-hint" role="status">
        {{ cloudRecovering }} 条 Chat 和 Work 会话待核对，可在看板的恢复区查看。
    </p>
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
        :open="openByStatus[group.state] ?? group.state !== ''"
        :data-task-state="group.state"
        :data-drop-target="destination === group.state || undefined"
        @toggle="rememberGroup(group.state, $event)"
        @dragover="dragOver(group.state, $event)"
        @dragleave="dragLeave(group.state, $event)"
        @drop="drop(group.state, $event)">
        <summary class="task-disclosure">
            <span>{{ group.label }}</span><small class="task-count">{{ group.sessions.length }}</small>
        </summary>
        <p v-if="!group.sessions.length" class="task-hint">暂无任务</p>
        <ul v-else class="task-list">
            <li v-for="card in group.sessions" :key="card.id" data-side-chat-host>
                <div class="task-row">
                    <button
                        class="task-title"
                        type="button"
                        data-side-chat-focus
                        :data-task-id="card.id"
                        :aria-current="currentSession?.id === card.id ? 'page' : undefined"
                        :draggable="canStart(card)"
                        :disabled="!card.canOpen"
                        :title="card.title"
                        @dragstart="startDrag(card, $event)"
                        @dragend="endDrag()"
                        @click="open(card.id)">
                        <span class="task-title-text">{{ card.title }}</span>
                        <small v-if="showProjectNames" class="task-project-name">{{ projectName(card) }}</small>
                    </button>
                    <span v-if="card.cloudSource" class="project-tag task-source">
                        {{ cloudSourceLabels[card.cloudSource] }}
                    </span>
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
import { cloudProjectKey } from "../../../extensions/cloud-directory";
import type { MainConversation } from "../../../extensions/desktop/main-conversation";
import { visibleStates } from "../../../extensions/placement";
import type { TaskSidebarBoard } from "../../../runtime/board/task-sidebar";
import { cloudProjectFacts, localProjectFacts, projectChoices, projectSearch } from "../../browse/project-choices";
import {
    confirmedSidebarProject,
    currentSidebarSession,
    projectScope,
    type SidebarScope,
    sessionsInSidebarScope,
} from "../../browse/sidebar-scope";
import { type EditorPorts, saveSessionEdit, stateEdit } from "../../edit/edits";
import SessionEditor from "../../edit/SessionEditor.vue";
import { type BoardSession, canChooseSessionState, cloudSourceLabels } from "../../session";
import { matchesSession, type SessionChanges } from "../../session-changes";
import { tryBrowserStorage } from "../../shared/browser-storage";
import SideChatActivity from "../../shared/card/SideChatActivity";
import { type Choice, Selection } from "../../shared/selection";
import { groupSessionColumns } from "../../sorting";

const { board, changes, mainConversation, setEnhancerVisible, expand } = defineProps<{
    board: TaskSidebarBoard;
    changes: SessionChanges;
    mainConversation: Readonly<Ref<MainConversation | null>>;
    setEnhancerVisible: (visible: boolean) => void;
    expand: (origin: HTMLElement) => void;
}>();
const model = shallowRef<ReturnType<TaskSidebarBoard["snapshot"]>>();
const viewKey = "codex-enhancer:task-sidebar-view";
const savedView = tryBrowserStorage(() => localStorage.getItem(viewKey));
const view = ref<"enhancer" | "native">(savedView === "native" ? "native" : "enhancer");
const scope = ref<SidebarScope>("all");
const views = [{ id: "enhancer", name: "按状态浏览" }, { id: "native", name: "原生分区" }] as const;
watch(() => model.value?.accountScope, (next, previous) => {
    if (previous !== undefined && next !== previous) scope.value = "all";
});
const openByStatus = ref<Record<string, boolean>>({});
const showEnhancer = computed(() => model.value?.taskSidebar === true && view.value === "enhancer");
const message = ref("");
const editor = useTemplateRef("editor");
const viewSelector = useTemplateRef("viewSelector");
const dragged = shallowRef<BoardSession>();
const destination = ref<string>();
const deferring = ref(false);
const taskStates = computed(() => model.value?.states ?? visibleStates("four"));
let stop: (() => void) | undefined;
let opening = 0;

watch(view, (mode) => tryBrowserStorage(() => localStorage.setItem(viewKey, mode)));
watch(
    showEnhancer,
    (visible) => {
        if (!visible) endDrag();
        setEnhancerVisible(visible);
        if (visible) void board.refresh().catch(() => {});
    },
    { flush: "post" },
);

const projected = computed(() => {
    const snapshot = model.value;
    if (!snapshot) return;
    const { items, loaded } = snapshot.projectCatalog;
    return changes.project({
        ...snapshot,
        health: {},
        projectCatalog: { loaded, items },
    });
});
const cloudRecovering = computed(() => model.value?.recoveringSessions?.filter((row) => row.cloudSource).length);
const groups = computed(() => {
    const snapshot = projected.value;
    if (!snapshot) return [];
    const sessions = sessionsInSidebarScope(snapshot.sessions, scope.value, currentSession.value);
    const { columns, unplaced } = groupSessionColumns(snapshot, sessions, true);
    return unplaced.length
        ? [...columns, { state: "", label: "未归列会话", sessions: unplaced }]
        : columns;
});

const currentSession = computed(() => currentSidebarSession(projected.value, mainConversation.value));
const followedProject = computed(() => confirmedSidebarProject(currentSession.value));
const projects = computed(() => projectChoices([
    ...(projected.value?.projectCatalog.items ?? []).map((item) => localProjectFacts(item)),
    ...(projected.value?.cloudProjects ?? []).map((item) => cloudProjectFacts({ ...item, id: cloudProjectKey(item.id) })),
], ({ id }) => projectScope(id)));
const projectNames = computed(() => new Map(projects.value.map(({ id, name }) => [id, name])));
const projectOptions = computed<Choice<SidebarScope>[]>(() => {
    const options: Choice<SidebarScope>[] = [
        { id: "all", name: "全部项目" }, { id: "follow", name: followLabel.value }, { id: "unassigned", name: "无项目" },
        ...projects.value,
    ];
    if (scope.value.startsWith("project:") && !options.some(({ id }) => id === scope.value))
        options.push({ id: scope.value, name: "所选项目 · 资料暂不可读", disabled: true });
    return options;
});
const showProjectNames = computed(() =>
    scope.value === "all" || (scope.value === "follow" && followedProject.value === undefined));
const followLabel = computed(() => {
    const project = followedProject.value;
    if (project === undefined) return "跟随当前会话";
    return `跟随 · ${project === null ? "无项目" : projectNames.value.get(projectScope(project)) || "项目资料读取中"}`;
});

function projectName(card: BoardSession) {
    if (card.projectId) return projectNames.value.get(projectScope(card.projectId)) || "项目资料读取中";
    return confirmedSidebarProject(card) === null ? "无项目" : "项目待确认";
}

function rememberGroup(state: string, event: Event) {
    const group = event.currentTarget as HTMLDetailsElement;
    if (group.isConnected) openByStatus.value[state] = group.open;
}

async function open(id: string) {
    const scope = model.value?.accountScope;
    const attempt = ++opening;
    message.value = "";
    try {
        await board.open(id);
    } catch (error) {
        if (scope && board.accountScope() === scope && attempt === opening && showEnhancer.value)
            message.value = errorText(error);
    }
}

function writable(card: BoardSession) {
    return !card.readOnly && !card.remote && !card.archived;
}

function canStart(card: BoardSession) {
    return card.lifecycleManaged === true && writable(card) && !changes.busy(model.value?.accountScope, card) && !deferring.value;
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
        Object.hasOwn(taskStates.value, state) &&
        state !== card.state &&
        canChooseSessionState(card, state)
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
        void editor.value.open(card, taskStates.value, editorPorts, { fixedState: state });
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
    if (!sameAccount(card)) throw new Error("当前无法保存，请刷新后重试。");
    if (edit.state) openByStatus.value[edit.state] = true;
    await saveSessionEdit({
        changes,
        snapshot: () => model.value ?? board.snapshot(),
        request: (_path, body) => board.save(body),
        invalidateSnapshot() {},
        load: async () => {
            try {
                const snapshot = await board.refresh();
                if (sameAccount(card) && snapshot.accountScope === card.accountScope)
                    model.value = snapshot;
            } catch {}
        },
        accept(confirmed) {
            if (!model.value || !sameAccount(card)) return;
            model.value = { ...model.value, sessions: model.value.sessions.map((row) =>
                row.id === confirmed.id ? confirmed : row) };
        },
    }, card, edit);
}

function cachedLabel(card: BoardSession) {
    if (card.cloudSource) return "上次确认，云端待核对";
    return card.taskStateConfirmedAt
        ? `离线，确认于 ${new Date(card.taskStateConfirmedAt * 1000).toLocaleString()}`
        : "离线，尚未确认";
}

const editorPorts: EditorPorts = {
    present: (card) => model.value?.sessions.some((row) => !row.archived && matchesSession(card, row)) === true,
    save,
    async refresh(card) {
        const snapshot = await board.refresh();
        const next = snapshot.sessions.find(({ id, accountScope }) =>
            id === card.id && accountScope === card.accountScope,
        );
        if (!next || !writable(next)) throw new Error("这条会话暂不可修改，请检查主机连接");
        return next;
    },
    failed(text, card) {
        if (sameAccount(card)) message.value = text;
    },
    async closed(card) {
        deferring.value = false;
        await nextTick();
        if (!sameAccount(card)) return;
        const title = sidebarElement<HTMLButtonElement>(`[data-task-id="${CSS.escape(card.id)}"]`);
        (title?.closest("details[open]") ? title : sidebarElement<HTMLButtonElement>("#sidebar-view"))?.focus();
    },
};

onMounted(() => {
    stop = board.subscribe((snapshot) => {
        if (model.value && model.value.accountScope !== snapshot.accountScope) {
            opening++;
            endDrag();
            deferring.value = false;
            message.value = "";
            scope.value = "all";
            openByStatus.value = {};
        }
        if (!board.cloudEnabled(snapshot.accountScope) && model.value?.cloudProjects?.some(
            ({id}) => scope.value === projectScope(cloudProjectKey(id)),
        )) scope.value = "all";
        if (dragged.value && !snapshot.sessions.some(({id}) => id === dragged.value?.id))
            endDrag();
        model.value = snapshot;
    }, () => view.value === "enhancer");
});
onUnmounted(() => {
    opening++;
    stop?.();
});
</script>
