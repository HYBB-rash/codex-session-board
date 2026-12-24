<template>
<div ref="taskList" v-show="showEnhancer" class="tasks" @pointercancel="archive.reset">
    <div v-if="archiveMessage" class="task-toast" role="alert"><p class="task-hint task-error">{{ archiveMessage }}</p></div>
    <div class="task-tools">
        <Selection v-if="showEnhancer && model" :key="model.accountScope" id="sidebar-project-scope" label="侧栏项目范围" :options="projectOptions"
                   :selected="scope" :search="projectSearch" @choose="scope = $event" />
        <button id="board-expand" type="button" popover="manual" class="board-handle" aria-expanded="false" aria-label="展开完整会话面板"
                @click="closeInfo(); expand($event.currentTarget as HTMLElement)">›</button>
    </div>
    <p v-if="!model" class="task-hint" role="status">{{ loading }}</p>
    <p v-if="scope === 'follow' && followedProject === undefined" class="task-hint" role="status">
        当前会话的项目待确认，暂显示全部。
    </p>
    <p v-for="row in summaries" :key="row.id" class="task-hint session-summary">
        {{ row.title }} · {{ row.hostLabel }}
    </p>
    <p v-if="message" class="task-hint task-error" role="alert">{{ message }}</p>
    <p
        v-for="host in model?.health.unsupportedRemoteHosts"
        :key="host.hostId"
        class="task-hint"
        role="status">
        {{ host.hostLabel }} · {{ host.reason }}
    </p>
    <component
        v-for="group in groups"
        :key="group.label || 'sessions'"
        :is="group.label ? 'details' : 'div'"
        class="task-group"
        :open="group.label ? (openByStatus[group.state] ?? group.state !== '') : undefined"
        :data-task-state="group.label ? group.state : undefined"
        :data-drop-target="destination === group.state || undefined"
        v-on="group.label ? groupListeners(group.state) : {}">
        <summary v-if="group.label" class="task-disclosure">
            <span>{{ group.label }}</span><small class="task-count">{{ group.sessions.length }}</small>
        </summary>
        <p v-if="!group.sessions.length" class="task-hint">暂无会话</p>
        <ul v-else class="task-list">
            <li v-for="{ card, progress, blocked } in group.sessions" :key="sessionVisitKey(card)" data-side-chat-host>
                <div class="task-row" @pointerenter="archive.enter(card)" @pointerleave="archive.reset">
                    <button
                        class="task-title"
                        type="button"
                        data-side-chat-focus
                        :data-task-id="card.id"
                        :aria-current="currentSession?.id === card.id ? 'page' : undefined"
                        :draggable="canStart(card)"
                        :disabled="!card.canOpen || !!progress"
                        @dragstart="startDrag(card, $event)"
                        @dragend="endDrag()"
                        @click="open(card)">
                        <UnreadTurn v-if="card.hasUnreadTurn" />
                        <span class="task-title-text">{{ card.title }}</span>
                        <SideChatFailure v-if="card.hasSideChatError" />
                    </button>
                    <small v-if="progress" class="task-progress" role="status">{{ progress }}</small>
                    <button v-if="!progress && !dragged && !deferring && taskLinkUrl(card)"
                            :key="taskLinkUrl(card)" class="task-action task-quick task-link" type="button"
                            title="复制会话链接" :aria-label="`复制会话链接，${sessionName(card)}，${sessionOrigin(card)}`"
                            @keydown.enter="$event.repeat && $event.preventDefault()" @click.stop="links.copy(card)">
                        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round">
                            <path v-if="links.copied(card)" d="m3 8 3 3 7-7"/>
                            <path v-else d="M6 5 8 3a3.54 3.54 0 0 1 5 5l-2 2M5 6 3 8a3.54 3.54 0 0 0 5 5l2-2M6 10l4-4"/>
                        </svg>
                    </button>
                    <button v-if="!progress && !blocked" class="task-action task-quick task-archive" type="button" title="归档会话"
                            :aria-label="`归档会话，${sessionName(card)}，${sessionOrigin(card)}`"
                            @focus="archive.enter(card)" @pointerdown.prevent="archive.press(card, $event)"
                            @keydown.enter="$event.repeat && $event.preventDefault()" @click.stop="archive.click(card, $event)">
                        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" stroke-linecap="round">
                            <rect x="1.8" y="3" width="12.4" height="3" rx="1"/><path d="M3 6v6a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6M6.5 8.6h3"/>
                        </svg>
                    </button>
                    <button class="task-action task-info" type="button"
                            :aria-label="`会话信息，${sessionName(card)}，${sessionOrigin(card)}`"
                            @pointermove="info(card, $event)" @pointerleave="closeInfo"
                            @focus="info(card, $event)" @blur="closeInfo" @click="info(card, $event)">
                        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round">
                            <circle cx="8" cy="8" r="6"/><path d="M7.4 7.5H8v3m-.7 0h1.5M8 5.35v.1"/>
                        </svg>
                    </button>
                </div>
                <SideChatActivity v-if="card.sideChatActivity" :activity="card.sideChatActivity" />
                <p v-if="card.presence === 'cachedUnknown'" class="task-hint">{{ cachedLabel(card) }}</p>
            </li>
        </ul>
    </component>
    <div id="session-link-status" role="status" aria-live="polite"></div>
    <dialog id="session-link-copy" aria-labelledby="session-link-title" aria-describedby="session-link-help">
        <h2 id="session-link-title">无法写入剪贴板</h2>
        <p id="session-link-help">链接已选中，可按 Ctrl+C 或 ⌘+C 手动复制。</p>
        <textarea aria-label="会话链接" readonly rows="2"></textarea>
        <form method="dialog" class="dialog-actions"><button type="submit">关闭</button></form>
    </dialog>
    <div id="task-details" ref="tip" popover="manual" role="tooltip"><Info /></div>
</div>
<div class="task-editor"><SessionEditor :key="model?.accountScope ?? ''" ref="editor" confirm-before-close /></div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, type Ref, ref, shallowRef, useTemplateRef, watch } from "vue";
import { errorText } from "../../../error-text";
import { cloudProjectKey } from "../../../extensions/cloud-directory";
import type { MainConversation } from "../../../extensions/desktop/main-conversation";
import { labels } from "../../../extensions/placement";
import type { TaskSidebarBoard } from "../../../runtime/board/task-sidebar";
import { cloudProjectFacts, localProjectFacts, projectChoices, projectSearch } from "../../browse/project-choices";
import {
    confirmedSidebarProject,
    currentSidebarSession,
    matchesSidebarScope,
    projectScope,
    type SidebarScope,
    sessionsInSidebarScope,
} from "../../browse/sidebar-scope";
import { type EditorPorts, saveSessionEdit, stateEdit } from "../../edit/edits";
import SessionEditor from "../../edit/SessionEditor.vue";
import { type BoardSession, canChooseSessionState, canMoveSession, sessionSummaries, sessionVisitKey } from "../../session";
import { matchesSession, matchesSessionMove, type SessionChanges } from "../../session-changes";
import { SideChatFailure, UnreadTurn } from "../../shared/card/details";
import SideChatActivity from "../../shared/card/SideChatActivity";
import { type Choice, Selection } from "../../shared/selection";
import { groupSessionColumns } from "../../sorting";
import { useTaskArchive } from "./task-archive";
import { sessionName, sessionOrigin, useTaskInfo } from "./task-info";
import { taskLinkUrl, useTaskLinks } from "./task-link";
import { useTaskMotion } from "./task-motion";

const { board, changes, active, mainConversation, setEnhancerVisible, expand } = defineProps<{
    board: TaskSidebarBoard;
    active: Readonly<Ref<boolean>>;
    changes: SessionChanges;
    mainConversation: Readonly<Ref<MainConversation | null>>;
    setEnhancerVisible: (visible: boolean) => void;
    expand: (origin: HTMLElement) => void;
}>();
const model = shallowRef<ReturnType<TaskSidebarBoard["snapshot"]>>();
const scope = ref<SidebarScope>("all");
watch(() => model.value?.accountScope, (next, previous) => {
    if (previous !== undefined && next !== previous) scope.value = "all";
});
const openByStatus = ref<Record<string, boolean>>({});
const showEnhancer = computed(() => active.value);
const loading = ref("正在读取会话…");
const failure = shallowRef<{ card: BoardSession; message: string }>();
const message = computed(() => failure.value && current(failure.value.card) ? failure.value.message : "");
const editor = useTemplateRef("editor");
const taskList = useTemplateRef("taskList");
const dragged = shallowRef<BoardSession>();
const destination = ref<string>();
const deferring = ref(false);
const taskStates = computed<Record<string, string>>(() => model.value?.states ?? labels);
let stop: (() => void) | undefined;
let opening = 0;

const projected = computed(() => {
    const snapshot = model.value;
    if (!snapshot) return;
    const { items, loaded } = snapshot.projectCatalog;
    return changes.project({
        ...snapshot,
        health: {},
        projectCatalog: { loaded, items },
    }, "sidebar");
});
const archive = useTaskArchive({
    board, model, changes,
    snapshot: () => projected.value ?? { states: labels, sessions: [], health: {}, projectCatalog: {loaded:false,items:[]} },
    active: () => showEnhancer.value, dragging: () => !!dragged.value, editing: () => deferring.value,
});
const archiveMessage = archive.message;
const links = useTaskLinks(taskList, () => showEnhancer.value ? projected.value?.sessions : undefined, board.accountScope);
const summaries = computed(() => projected.value
    ? sessionSummaries(projected.value).filter((row) => matchesSidebarScope(row, scope.value, currentSession.value))
    : []);
const groups = computed(() => {
    const snapshot = projected.value;
    if (!snapshot) return [];
    const sessions = sessionsInSidebarScope(snapshot.sessions, scope.value, currentSession.value);
    const { columns, unplaced } = groupSessionColumns(snapshot, sessions);
    const other = unplaced.filter((card) => !card.cloudSource);
    const work = unplaced.filter((card) => card.cloudSource);
    const onlyPlain = other.length && !work.length && columns.every((column) => !column.sessions.length);
    const ordered = [
        ...(other.length ? [{ state: "", label: "", sessions: other }] : []),
        ...(onlyPlain ? [] : columns),
        ...(work.length ? [{ state: "", label: "未归列会话", sessions: work }] : []),
    ];
    return ordered.map((group) => ({
        ...group,
        sessions: group.sessions.map((card) => ({card, ...archive.status(card)})),
    }));
});

useTaskMotion(taskList, groups);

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
const followLabel = computed(() => {
    const project = followedProject.value;
    if (project === undefined) return "跟随当前会话";
    return `跟随 · ${project === null ? "无项目" : projectNames.value.get(projectScope(project)) || "项目资料读取中"}`;
});

const { Info, request: showInfo, close: closeInfo } = useTaskInfo(useTemplateRef("tip"), (target) => {
    const card = projected.value?.sessions.find((row) => !row.archived && matchesSession(target, row));
    if (!card) return;
    const project = confirmedSidebarProject(card);
    return {
        card,
        state: (card.state && taskStates.value[card.state]) || "未归列",
        project: project === undefined ? "项目待确认" : project === null ? "无项目" :
            card.cloudProject || projectNames.value.get(projectScope(project)) || "项目名称暂不可读",
        blocked: archive.status(card).blocked,
    };
});

function info(card: BoardSession, event: Event) {
    if (showEnhancer.value && !dragged.value && !deferring.value) showInfo(card, event);
}

watch(
    showEnhancer,
    (visible) => {
        if (!visible) { closeInfo(); archive.reset(); endDrag(); }
        setEnhancerVisible(visible);
        if (visible) {
            loading.value = "正在读取会话…";
            void board.activate().catch(() => {
                loading.value = "暂时无法读取会话，请在看板查看连接详情。";
            });
        }
    },
    { immediate: true, flush: "post" },
);

function groupListeners(state: string) {
    return {
        toggle: (event: Event) => rememberGroup(state, event),
        dragover: (event: DragEvent) => dragOver(state, event),
        dragleave: (event: DragEvent) => dragLeave(state, event),
        drop: (event: DragEvent) => drop(state, event),
    };
}

function rememberGroup(state: string, event: Event) {
    const group = event.currentTarget as HTMLDetailsElement;
    if (!group.open) closeInfo();
    if (group.isConnected) openByStatus.value[state] = group.open;
}

async function open(card: BoardSession) {
    if (!current(card)) return;
    const scope = model.value?.accountScope;
    const attempt = ++opening;
    failure.value = undefined;
    try {
        await board.open(card.id);
    } catch (error) {
        if (scope && board.accountScope() === scope && attempt === opening && showEnhancer.value)
            failure.value = { card, message: errorText(error) };
    }
}

function writable(card: BoardSession) {
    return !card.readOnly && !card.remote && !card.archived;
}

function canStart(card: BoardSession) {
    return canMoveSession(card) && writable(card) && !changes.busy(model.value?.accountScope, card) && !deferring.value;
}

function currentMove(card: BoardSession) {
    return model.value?.accountScope === card.accountScope &&
        matchesSessionMove(card, model.value?.sessions.find((row) => row.id === card.id));
}

function startDrag(card: BoardSession, event: DragEvent) {
    if (!currentMove(card) || !canStart(card) || !event.dataTransfer) {
        event.preventDefault();
        return;
    }
    failure.value = undefined;
    archive.reset();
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
        currentMove(card) && state !== card.state &&
        canChooseSessionState(card, state)
    );
}

function dragOver(state: string, event: DragEvent) {
    const card = dragged.value;
    if (!card || !event.dataTransfer) return;
    destination.value = accepts(card, state) ? state : undefined;
    if (!destination.value) {
        event.dataTransfer.dropEffect = "none";
        return;
    }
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
        if (!current(card)) return;
        failure.value = { card, message: errorText(error) };
        void board.refresh().catch(() => undefined);
    });
}

function current(card: BoardSession) {
    return model.value?.accountScope === card.accountScope &&
        model.value?.sessions.some((row) => !row.archived && matchesSession(card,row)) === true;
}

function sidebarElement<ElementType extends HTMLElement>(selector: string) {
    const root = taskList.value?.getRootNode();
    return root instanceof ShadowRoot ? root.querySelector<ElementType>(selector) : undefined;
}

async function save(card: BoardSession, edit: ReturnType<typeof stateEdit>) {
    if (!current(card)) throw new Error("当前无法保存，请刷新后重试。");
    if (edit.state) openByStatus.value[edit.state] = true;
    await saveSessionEdit({
        changes,
        snapshot: () => model.value ?? board.snapshot(),
        request: (_path, body) => board.save(body),
        invalidateSnapshot() {},
        load: async () => {
            try {
                const before = model.value;
                const snapshot = await board.refresh();
                if (before === model.value && current(card) && snapshot.accountScope === card.accountScope)
                    model.value = snapshot;
            } catch {}
        },
        accept(confirmed) {
            if (!model.value || !current(card)) return;
            model.value = { ...model.value, sessions: model.value.sessions.map((row) =>
                matchesSession(confirmed, row) ? confirmed : row) };
        },
    }, card, edit);
}

function cachedLabel(card: BoardSession) {
    if (card.cloudSource) return "上次确认，客户端待核对";
    return card.taskStateConfirmedAt
        ? `离线，确认于 ${new Date(card.taskStateConfirmedAt * 1000).toLocaleString()}`
        : "离线，尚未确认";
}

const editorPorts: EditorPorts = {
    present: current,
    save,
    async refresh(card) {
        const snapshot = await board.refresh();
        const next = snapshot.sessions.find((row) => matchesSession(card,row));
        if (!next || !writable(next)) throw new Error("这条会话暂不可修改，请检查主机连接");
        return next;
    },
    failed(text, card) {
        if (current(card)) failure.value = { card, message: text };
    },
    async closed(card) {
        deferring.value = false;
        await nextTick();
        if (!current(card)) return;
        const title = sidebarElement<HTMLButtonElement>(`[data-task-id="${CSS.escape(card.id)}"]`);
        (title?.closest("details[open]") ? title : sidebarElement<HTMLButtonElement>("#sidebar-project-scope"))?.focus();
    },
};

onMounted(() => {
    stop = board.subscribe((snapshot, cloudPending) => {
        if (model.value && model.value.accountScope !== snapshot.accountScope) {
            closeInfo();
            opening++;
            endDrag();
            deferring.value = false;
            failure.value = undefined;
            scope.value = "all";
            openByStatus.value = {};
        }
        if (!board.cloudEnabled(snapshot.accountScope) && model.value?.cloudProjects?.some(
            ({id}) => scope.value === projectScope(cloudProjectKey(id)),
        )) scope.value = "all";
        model.value = snapshot;
        archive.update(cloudPending);
        if (dragged.value && !currentMove(dragged.value)) endDrag();
        if (failure.value && !current(failure.value.card)) failure.value = undefined;
    }, () => active.value);
});
onUnmounted(() => {
    opening++;
    stop?.();
});
</script>
