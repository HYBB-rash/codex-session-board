<template>
<div ref="taskList" :lang="getLocale()" v-show="showEnhancer" class="tasks" :data-touch="touch || undefined" @pointercancel="archive.reset">
    <ResultBubble v-if="showEnhancer && failure && current(failure.card)" :key="failure.key" floating
                  :title="sessionTitle(failure.card)" :message="failure.message" :duration="7000" @dismiss="failure = undefined" />
    <div class="task-tools">
        <Selection v-if="showEnhancer && model" :key="model.accountScope" id="sidebar-project-scope" :label="sidebarText('scope')" :options="projectOptions"
                   :selected="scope" :search="projectSearch()" @choose="scope = $event" />
        <button id="board-expand" type="button" popover="manual" class="board-handle" aria-expanded="false" :aria-label="sidebarText('expand')"
                @click="closeInfo(); expand($event.currentTarget as HTMLElement)">›</button>
    </div>
    <p v-if="!model" class="task-hint" role="status">{{ sidebarText(loadFailed ? "failed" : "loading") }}</p>
    <p v-if="scope === 'follow' && followedProject === undefined" class="task-hint" role="status">
        {{ sidebarText("pending") }}
    </p>
    <p v-for="row in summaries" :key="row.id" class="task-hint session-summary">
        {{ sessionTitle(row) }} · {{ sessionHost(row) }}
    </p>
    <p
        v-for="host in model?.health.unsupportedRemoteHosts"
        :key="host.hostId"
        class="task-hint"
        role="status">
        {{ host.hostLabel }} · {{ displayDiagnostic(host.reason) }}
    </p>
    <component
        v-for="group in groups"
        :key="group.id" :data-task-group="group.id"
        :is="group.id !== 'plain' ? 'details' : 'div'"
        class="task-group"
        :open="group.id !== 'plain' ? (openByStatus[group.id] ?? group.state !== '') : undefined"
        :data-task-state="group.id !== 'plain' ? group.state : undefined"
        :data-drop-target="destination === group.state || undefined"
        @pointerdown.capture="layout.hold"
        v-on="group.id !== 'plain' ? groupListeners(group.id, group.state) : {}">
        <summary v-if="group.id !== 'plain'" class="task-disclosure">
            <span>{{ group.state ? stateName(group.state) : common("unplaced") }}</span><small v-if="group.sessions.length" class="task-count" :aria-label="common('count', {count: group.sessions.length})">{{ formatNumber(group.sessions.length) }}</small>
        </summary>
        <ul v-if="group.sessions.length || layout.tracks(group.id)" class="task-list" :style="layout.tracks(group.id)">
            <li v-for="{ card, progressCode, progress, blocked, pinnedAt } in group.sessions" :key="sessionVisitKey(card)"
                :style="layout.row(group.id, card)" data-side-chat-host>
                <div class="task-row" @pointerenter="archive.enter(card)" @pointerleave="archive.leave">
                    <button
                        class="task-title"
                        type="button"
                        data-side-chat-focus
                        :data-task-id="card.id"
                        :aria-current="currentSession?.id === card.id ? 'page' : undefined"
                        :draggable="canStart(card)"
                        :disabled="!card.canOpen || !!progressCode"
                        @dragstart="startDrag(card, $event)"
                        @dragend="endDrag()"
                        @click="open(card)">
                        <UnreadTurn v-if="card.hasUnreadTurn" />
                        <span class="task-title-text">{{ sessionTitle(card) }}</span>
                        <SideChatFailure v-if="card.hasSideChatError" />
                    </button>
                    <small v-if="progressCode" class="task-progress" :data-archive-phase="progressCode" role="status">{{ progress?.() }}</small>
                    <button v-if="touch && !dragged && !progressCode" type="button" class="task-action task-more"
                            :popovertarget="`task-options-${card.id}`"
                            @pointerdown="archive.move"
                            :aria-label="actionLabel('more', card)">
                        <BoardIcon name="more" />
                    </button>
                    <div class="task-options" :id="touch ? `task-options-${card.id}` : undefined"
                         :popover="touch && showEnhancer && !progressCode && !dragged ? 'auto' : undefined">
                        <button v-if="!progressCode && !dragged && taskLinkUrl(card)"
                                :key="taskLinkUrl(card)" class="task-action task-link" type="button"
                                :title="shell('copy')" :aria-label="actionLabel('copy', card)"
                                @keydown.enter="$event.repeat && $event.preventDefault()" @click.stop="links.copy(card)">
                            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round">
                                <path v-if="links.copied(card)" d="m3 8 3 3 7-7"/>
                                <path v-else d="M6 5 8 3a3.54 3.54 0 0 1 5 5l-2 2M5 6 3 8a3.54 3.54 0 0 0 5 5l2-2M6 10l4-4"/>
                            </svg>
                        </button>
                        <button v-if="!progressCode && !blocked" class="task-action task-archive" type="button" :title="common('archive')"
                                :aria-label="actionLabel('archive', card)"
                                @focus="archive.enter(card)" @pointerdown.prevent="archive.press(card, $event)"
                                @keydown.enter="$event.repeat && $event.preventDefault()" @click.stop="archive.click(card, $event)">
                            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" stroke-linecap="round">
                                <rect x="1.8" y="3" width="12.4" height="3" rx="1"/><path d="M3 6v6a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6M6.5 8.6h3"/>
                            </svg>
                        </button>
                        <button class="task-action task-info" type="button"
                                :aria-label="actionLabel('info', card)"
                                @pointermove="info(card, $event)" @pointerleave="closeInfo"
                                @focus="info(card, $event)" @blur="closeInfo" @click="info(card, $event)">
                            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round">
                                <circle cx="8" cy="8" r="6"/><path d="M7.4 7.5H8v3m-.7 0h1.5M8 5.35v.1"/>
                            </svg>
                        </button>
                    </div>
                    <button v-if="pinnedAt !== undefined && !progressCode" class="task-action task-pin" type="button"
                            :aria-pressed="!!pinnedAt" :disabled="!!dragged"
                            :title="sidebarText(pinnedAt ? 'unpin' : 'pin')"
                            :aria-label="actionLabel('pin', card)"
                            @keydown.enter="$event.repeat && $event.preventDefault()" @pointerdown.prevent
                            @click.stop="pins.toggle(card, $event)">
                        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" :fill="pinnedAt ? 'currentColor' : 'none'"
                             stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">
                            <path d="M 7 3 L 17 3 L 17 5 L 16 6 L 16 11 L 19 14 L 19 15 L 5 15 L 5 14 L 8 11 L 8 6 L 7 5 Z M 12 15 L 12 22"/>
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
        <h2 id="session-link-title">{{ linkText("failed") }}</h2>
        <p id="session-link-help">{{ linkText("help") }}</p>
        <textarea :aria-label="linkText('label')" readonly rows="2"></textarea>
        <form method="dialog" class="dialog-actions"><button type="submit">{{ common("close") }}</button></form>
    </dialog>
    <div id="task-details" ref="tip" popover="manual" role="tooltip"><Info /></div>
</div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, type Ref, ref, shallowRef, useTemplateRef, watch } from "vue";
import { cloudProjectKey } from "../../../extensions/cloud-directory";
import type { MainConversation } from "../../../extensions/desktop/main-conversation";
import { activePlacement, type BoardState } from "../../../extensions/placement";
import { columnText } from "../../../i18n/columns";
import { common, stateName } from "../../../i18n/common";
import { formatDateTime, formatNumber, getLocale, type LiveText, searchTerms } from "../../../i18n/core";
import { diagnosticText, displayDiagnostic, localizedError } from "../../../i18n/diagnostics";
import { linkText } from "../../../i18n/link";
import { scopeText } from "../../../i18n/scope";
import { shell } from "../../../i18n/shell";
import { sidebarAction, sidebarText } from "../../../i18n/sidebar";
import type { TaskSidebarBoard } from "../../../runtime/board/task-sidebar";
import ResultBubble from "../../archive/ResultBubble.vue";
import { BoardIcon } from "../../browse/icon";
import { cloudProjectFacts, localProjectFacts, projectChoices, projectSearch } from "../../browse/project-choices";
import {
    confirmedSidebarProject,
    currentSidebarSession,
    matchesSidebarScope,
    projectScope,
    type SidebarScope,
    sessionsInSidebarScope,
} from "../../browse/sidebar-scope";
import { saveSessionEdit } from "../../edit/edits";
import { type BoardSession, canChooseSessionState, canMoveSession, cloudProjectName, sessionHost, sessionSummaries, sessionTitle, sessionVisitKey } from "../../session";
import { matchesSession, matchesSessionMove, type SessionChanges } from "../../session-changes";
import { SideChatFailure, UnreadTurn } from "../../shared/card/details";
import SideChatActivity from "../../shared/card/SideChatActivity";
import { type Choice, Selection } from "../../shared/selection";
import { groupSessionColumns } from "../../sorting";
import { useTaskArchive } from "./task-archive";
import { sessionName, sessionOrigin, useTaskInfo } from "./task-info";
import { useTaskLayout } from "./task-layout";
import { taskLinkUrl, useTaskLinks } from "./task-link";
import { useTaskMotion } from "./task-motion";
import { useTaskPins } from "./task-pins";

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
const coarsePointer = window.matchMedia("(pointer: coarse)");
const touch = ref(coarsePointer.matches);
function updatePointer() {
    touch.value = coarsePointer.matches;
}
const loadFailed = ref(false);
const failure = shallowRef<{ key: number; card: BoardSession; message: LiveText }>();
let noticeId = 0;
function feedback(card: BoardSession, message: LiveText) {
    failure.value = message && current(card) ? { key: ++noticeId, card, message } : undefined;
}
const taskList = useTemplateRef("taskList");
const dragged = shallowRef<BoardSession>();
const destination = ref<string>();
const taskStates = computed<Record<string, string>>(() => model.value?.states ?? {});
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
    board, model, changes, feedback,
    snapshot: () => projected.value ?? { states: {}, sessions: [], health: {}, projectCatalog: {loaded:false,items:[]} },
    active: () => showEnhancer.value, dragging: () => !!dragged.value,
});
const links = useTaskLinks(taskList, () => showEnhancer.value ? projected.value?.sessions : undefined, board.accountScope);
const pins = useTaskPins(board, () => showEnhancer.value ? model.value : undefined, feedback);
const summaries = computed(() => projected.value
    ? sessionSummaries(projected.value).filter((row) => matchesSidebarScope(row, scope.value, currentSession.value))
    : []);
const sidebarOrder: readonly string[] = ["blocked", "review", "deferred", "in_progress"] satisfies BoardState[];
const groups = computed(() => {
    const snapshot = projected.value;
    if (!snapshot) return [];
    const sessions = sessionsInSidebarScope(snapshot.sessions, scope.value, currentSession.value);
    const { columns, unplaced } = groupSessionColumns(snapshot, sessions);
    const other = unplaced.filter((card) => !card.cloudSource);
    const work = unplaced.filter((card) => card.cloudSource);
    const onlyPlain = other.length && !work.length && columns.every((column) => !column.sessions.length);
    const ordered: {id: BoardState | "plain" | "unplaced-work"; state: BoardState | ""; sessions: BoardSession[]}[] = [
        ...(other.length ? [{ id: "plain", state: "", sessions: other } as const] : []),
        ...(onlyPlain ? [] : columns.sort((a, b) => sidebarOrder.indexOf(a.state) - sidebarOrder.indexOf(b.state)).map((column) => ({ ...column, id: column.state }))),
        ...(work.length ? [{ id: "unplaced-work", state: "", sessions: work } as const] : []),
    ];
    return ordered.map((group) => ({
        ...group,
        sessions: group.sessions
            .map((card) => ({ card, ...archive.status(card), pinnedAt: pins.rank(card) }))
            .sort((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0)),
    }));
});

const layout = useTaskLayout(taskList, groups, dragged);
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
        { id: "all", name: common("allSessions"), keywords: searchTerms(common.catalog.allSessions) },
        { id: "follow", name: followLabel.value, keywords: followKeywords.value },
        { id: "unassigned", name: common("daily"), keywords: searchTerms(common.catalog.daily) },
        ...projects.value,
    ];
    if (scope.value.startsWith("project:") && !options.some(({ id }) => id === scope.value))
        options.push({ id: scope.value, name: scopeText("unavailable", { name: sidebarText("selected") }), disabled: true });
    return options;
});
const followKeywords = computed(() => {
    const project = followedProject.value;
    if (project === undefined) return searchTerms(sidebarText.catalog.followCurrent);
    const name = project === null ? common.catalog.daily :
        projects.value.find(({ id }) => id === projectScope(project))?.keywords ?? sidebarText.catalog.projectLoading;
    return searchTerms(sidebarText.catalog.following, name);
});
const followLabel = computed(() => {
    const project = followedProject.value;
    if (project === undefined) return sidebarText("followCurrent");
    const name = project === null ? common("daily") : projectNames.value.get(projectScope(project)) || sidebarText("projectLoading");
    return sidebarText("following", { name });
});

const { Info, request: showInfo, close: closeInfo } = useTaskInfo(useTemplateRef("tip"), (target) => {
    const card = projected.value?.sessions.find((row) => !row.archived && matchesSession(target, row));
    if (!card) return;
    const project = confirmedSidebarProject(card);
    const state = activePlacement(card.state);
    return {
        card,
        stateLabel: state ? stateName(state) : columnText("unplaced"),
        project: project === undefined ? scopeText("unknown") : project === null ? common("daily") :
            cloudProjectName(card) || projectNames.value.get(projectScope(project)) || sidebarText("projectUnavailable"),
        blocked: archive.status(card).blocked,
    };
});

function actionLabel(action: keyof typeof sidebarAction.catalog, card: BoardSession) {
    return sidebarAction(action, { title: sessionName(card), origin: sessionOrigin(card) });
}

function info(card: BoardSession, event: Event) {
    if (showEnhancer.value && !dragged.value) showInfo(card, event);
}

watch(
    showEnhancer,
    (visible) => {
        if (!visible) { failure.value = undefined; closeInfo(); archive.reset(); endDrag(); }
        setEnhancerVisible(visible);
        if (visible) {
            loadFailed.value = false;
            void board.activate().catch(() => {
                loadFailed.value = true;
            });
        }
    },
    { immediate: true, flush: "post" },
);

function groupListeners(id: string, state: string) {
    return {
        toggle: (event: Event) => rememberGroup(id, event),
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
            feedback(card, diagnosticText(error));
    }
}

function canStart(card: BoardSession) {
    return canMoveSession(card) && !card.remote && !changes.busy(model.value?.accountScope, card);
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
    void save(card, state).catch((error) => {
        if (!current(card)) return;
        feedback(card, diagnosticText(error));
        void board.refresh().catch(() => undefined);
    });
}

function current(card: BoardSession) {
    return model.value?.accountScope === card.accountScope &&
        model.value?.sessions.some((row) => !row.archived && matchesSession(card,row)) === true;
}

async function save(card: BoardSession, state: string) {
    if (!current(card)) throw localizedError(() => columnText("moving"));
    openByStatus.value[state] = true;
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
    }, card, { state });
}

function cachedLabel(card: BoardSession) {
    if (card.cloudSource) return columnText("cached");
    return card.taskStateConfirmedAt
        ? columnText("offline", {time: formatDateTime(card.taskStateConfirmedAt * 1000)})
        : columnText("unknown");
}

onMounted(() => {
    coarsePointer.addEventListener("change", updatePointer);
    stop = board.subscribe((snapshot, cloudPending) => {
        if (model.value && model.value.accountScope !== snapshot.accountScope) {
            layout.release();
            closeInfo();
            opening++;
            endDrag();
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
    coarsePointer.removeEventListener("change", updatePointer);
    opening++;
    stop?.();
});
</script>
