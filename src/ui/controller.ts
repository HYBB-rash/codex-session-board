import { computed, nextTick, ref, shallowRef, watch, watchEffect } from "vue";
import type { CloudProject } from "../extensions/cloud-directory.js";
import type { SortPreference } from "../extensions/column-sort.js";
import type { RecoveringSession, ScanningSession } from "../extensions/service.js";
import { type LiveText, readText } from "../i18n/core.js";
import { diagnosticText, displayDiagnostic } from "../i18n/diagnostics.js";
import { feedbackText } from "../i18n/feedback.js";
import type { ConversationTools } from "../navigation/contract";
import { createBoardArchive } from "./archive/controls";
import type { DesktopResults } from "./archive/pilot";
import type { BoardFilterMemory } from "./browse/filters";
import { type CatalogProject, createBoardBrowse, type HostIdentity } from "./browse/scope";
import { type BoardModel, mountBoard } from "./columns";
import { createBoardNewTarget } from "./connection/new/target";
import { createProjectAssignment } from "./connection/project-assignment";
import { createBoardDictation, type OpenDictation } from "./edit/board-voice";
import { createBoardEdits, type OpenEditor } from "./edit/edits";
import { createTitleEdits } from "./edit/title-edits";
import { bindFeedback } from "./feedback";
import { createBoardHealth } from "./health/banner";
import type { BoardHealth } from "./health/report";
import type { BoardPageOptions } from "./mount";
import { createPluginUpdate } from "./plugin-update";
import type ReplyPreview from "./preview/ReplyPreview.vue";
import type { ProjectProjection } from "./projects/optimistic";
import { createReplySortScope } from "./reply-sort-scope";
import {
    type BoardSession,
    cardSelector,
    sessionDate as date,
    type PreviewSession,
    type SessionRows,
} from "./session";
import {
    createSessionChanges,
    matchesSession,
    matchesSessionMove,
    type SessionChanges,
} from "./session-changes";
import { createSessionLinkCopy } from "./session-link";
import { tryBrowserStorage } from "./shared/browser-storage";
import { createColumnSortSave, groupSessionColumns, type ReplyColumnCache } from "./sorting";

export type CloudHistoryStatus = "more" | "loading" | "incomplete" | "complete";

export interface BoardSnapshot {
    offline?: boolean;
    accountScope?: string;
    recentResults?: boolean;
    states: Record<string, string>;
    sessions: BoardSession[];
    recoveringSessions?: RecoveringSession[];
    scanningSessions?: ScanningSession[];
    archivedSessions?: BoardSession[];
    cloudArchiveStatus?: CloudHistoryStatus;
    cloudActiveStatus?: CloudHistoryStatus;
    cloudEnabled?: boolean;
    cloudSync?: import("../extensions/desktop/cloud-history.js").HistoryProgress;
    cloudLoading?: boolean;
    cloudIssues?: string[];
    cloudProjects?: CloudProject[];
    health: BoardHealth;
    projectCatalog: {
        loaded: boolean;
        items: CatalogProject[];
        error?: string | null;
        remoteHosts?: HostIdentity[];
        cached?: boolean;
        incomplete?: boolean;
        pending?: boolean;
    };
    pendingDrafts?: { project: string; requestId: string }[];
    columnSorts?: Record<string, SortPreference>;
    recentReplySort?: boolean;
}

export interface BoardRequest {
    (path: string, body?: object, origin?: HTMLElement, signal?: AbortSignal): Promise<unknown>;
    currentAccess?(displayed: BoardSnapshot): SessionRows;
}

export interface BoardWritePorts {
    snapshot(): BoardSnapshot;
    announce(message: LiveText, error?: boolean, card?: BoardSession): void;
    busy(): boolean;
    render(resetState?: string | null): void;
    invalidateSnapshot(): void;
    load(): Promise<void>;
}

export interface BoardDialogPorts extends Pick<BoardWritePorts, "announce"> {
    locked(): boolean;
    saving(): boolean;
    updateFilterLock(): void;
    dialogClosed(): void;
}

export interface BoardConversation {
    bindTools?(factory: (id?: string) => ConversationTools): void;
    open(id: string, origin?: HTMLElement, restoreFocus?: () => void): Promise<boolean>;
    close(): void;
}

declare global {
    interface Window {
        boardOpenLink?: (url: string) => Promise<void>;
    }
}

export function startBoardPage(
    root: HTMLElement,
    openEditor: OpenEditor,
    preview: () => InstanceType<typeof ReplyPreview> | null,
    transport: BoardRequest,
    replaceAccount: (snapshot: BoardSnapshot) => void,
    initial?: BoardSnapshot,
    conversation?: BoardConversation,
    entry = conversation ? "desktop" : "web",
    desktopResults?: DesktopResults,
    filterMemory?: BoardFilterMemory,
    subscribedChanges?: SessionChanges,
    openDictation?: OpenDictation,
    assistance: { titles?: BoardPageOptions["titles"]; polish?: BoardPageOptions["polish"] } = {},
) {
    const openConversation = conversation?.open;
    const changes = subscribedChanges ?? createSessionChanges();
    const lifetime = new AbortController();
    const rootNode = root.getRootNode() as ShadowRoot | Document;
    const empty: BoardSnapshot = {
        states: {},
        sessions: [],
        health: {},
        projectCatalog: { loaded: false, items: [] },
    };
    const accepted = shallowRef<BoardSnapshot>();
    const saving = ref<true | string>();
    const creating = ref(false);
    const refreshing = ref(false);
    const cloudSettingPending = ref(false);
    const syncPending = ref(false);
    const cloudSettingError = shallowRef<LiveText>("");
    const readError = shallowRef<LiveText | null>(null);
    let observedAt = 0;
    let reading: { promise: Promise<void>; controller: AbortController } | undefined;
    let openingSession = false;
    const visible = ref(true);
    const dictate = createBoardDictation(
        openDictation,
        () => {
            const page = accepted.value;
            if (!visible.value || readError.value || !page || page.offline) return;
            return page.sessions.some((card) => card.state === "deferred")
                ? page.accountScope
                : undefined;
        },
        lifetime.signal,
    );

    function byId<Element extends HTMLElement>(id: string): Element {
        const element = root.querySelector(`#${id}`);
        if (!element) throw new Error(feedbackText("missing", { id }));
        return element as Element;
    }

    const snapshot = () => accepted.value ?? empty;
    const display = computed(() => changes.project(snapshot()));
    const displaySnapshot = () => display.value;
    const savingNow = () => saving.value !== undefined;
    const creatingNow = () => creating.value;
    const setSaving = (value?: true | string) => {
        saving.value = value;
    };
    const busy = () => savingNow() || creatingNow();
    const editorOpen = () => byId<HTMLDialogElement>("editor").open;
    const dragActive = (): boolean => Boolean(board.drag.source);
    const movingId = () => (typeof saving.value === "string" ? saving.value : undefined);
    const savingWithoutMove = () => savingNow() && !movingId();
    const sessionById = (id: string) => snapshot().sessions.find((row) => row.id === id);
    const sessionActionBlocked = (id: string) =>
        board.drag.suppressesClick || savingWithoutMove() || movingId() === id;
    const request: BoardRequest = async (path, body, origin, signal) => {
        signal?.throwIfAborted();
        lifetime.signal.throwIfAborted();
        if (body !== undefined) updateFilterLock();
        const result = await transport(path, body, origin, signal);
        signal?.throwIfAborted();
        lifetime.signal.throwIfAborted();
        return result;
    };

    async function openSession(
        id: string,
        native?: () => Promise<boolean>,
    ): Promise<true | undefined> {
        if (sessionActionBlocked(id) || openingSession) return;
        const current = sessionById(id);
        if (!current || current.canOpen === false) {
            announce(() => feedbackText("offline"), true);
            return;
        }
        openingSession = true;
        try {
            if (native) return (await native()) || undefined;
            return await navigate(current);
        } catch (error) {
            if (matchesSession(current, sessionById(id))) announce(diagnosticText(error), true);
            return;
        } finally {
            openingSession = false;
        }
    }

    async function navigate(current: BoardSession) {
        announce(() => feedbackText("opening"));
        await request("/api/open", { id: current.id });
        if (!matchesSession(current, sessionById(current.id))) return;
        announce(() => feedbackText("sent"));
        return true as const;
    }

    function openLink(url: string) {
        if (window.boardOpenLink)
            window.boardOpenLink(url).catch(() => announce(() => feedbackText("link"), true));
        else window.open(url, "_blank", "noopener,noreferrer");
    }

    function currentSessionLink(id: string) {
        const link = sessionById(id)?.sessionLink;
        return !readError.value && link && "url" in link ? link.url : undefined;
    }

    function mountColumns(): ReturnType<typeof mountBoard> {
        const saveSort = createColumnSortSave({
            ...page,
            canChange: canChangeColumnSort,
            setSaving,
            showSorts(columnSorts) {
                accepted.value = { ...snapshot(), columnSorts };
            },
        });
        return mountBoard(
            {
                viewport: byId("board-viewport"),
                unplaced: byId("unplaced"),
                jump: byId("jump"),
                filters: byId("board-filters"),
            },
            {
                signal: lifetime.signal,
                date,
                project: browse.projectPresentation,
                actions: archive.cardActions,
                currentMove: (session) => matchesSessionMove(session, sessionById(session.id)),
                canSort: canChangeColumnSort,
                saveSort,
                canAssign: assignment.canAssign,
                nativeConversation: openConversation !== undefined,
                ...(sessionLinks && {
                    copySessionLink(id) {
                        const card = sessionById(id);
                        const url = currentSessionLink(id);
                        if (card && url)
                            void sessionLinks.copy(
                                id,
                                url,
                                () =>
                                    matchesSession(card, sessionById(id)) &&
                                    currentSessionLink(id) === url,
                            );
                    },
                    sessionLinkCopied(id, url) {
                        const copied = sessionLinks.copied.value;
                        return copied?.id === id && copied.url === url;
                    },
                }),
                openCard(session, focus, origin) {
                    const current = sessionById(session.id);
                    if (!current || !matchesSession(session, current)) return;
                    if (!openConversation) void preview()?.open(current, focus);
                    else if (!creatingNow())
                        void openSession(current.id, () => openConversation(current.id, origin));
                },
                titles,
                reason: edits.reason,
                edit: edits.open,
                assign: assignment.open,
                archive: archive.click,
                pressArchive: archive.press,
                restorePlacement: archive.restorePlacement,
                editorOpen,
                announce,
                move: edits.move,
                refresh: render,
            },
        );
    }

    const feedback = bindFeedback(byId("feedback"), lifetime.signal);
    let noticeId = 0;
    const notice = shallowRef<{ key: number; message: LiveText; card?: BoardSession }>();
    function dismissNotice() {
        notice.value = undefined;
    }
    function currentNotice() {
        const card = notice.value?.card;
        if (!card) return notice.value;
        const data = snapshot();
        const recovery = data.recoveringSessions?.find((row) => row.id === card.id);
        return matchesSession(card, sessionById(card.id) ?? recovery?.archiveTarget)
            ? notice.value
            : undefined;
    }
    function announce(message: LiveText, error = false, card?: BoardSession) {
        if (lifetime.signal.aborted) return;
        feedback(error ? "" : message);
        if (!error || !message || !visible.value) return dismissNotice();
        const account = desktopResults?.active.value;
        if (account && account.scope === snapshot().accountScope) account.bubble.value = undefined;
        notice.value = { key: ++noticeId, message, ...(card && { card }) };
    }
    const canChangeColumnSort = () => !busy() && !dragActive() && !editorOpen();
    const filtersLocked = (): boolean =>
        Boolean(
            dragActive() ||
                savingWithoutMove() ||
                creating.value ||
                editorOpen() ||
                root.querySelector(
                    "#new-target[open], #draft-recovery[open], #project-assignment[open]",
                ),
        );
    const updateFilterLock = () => {
        if (!lifetime.signal.aborted) browse.filters.updateLock();
    };

    const replyColumns: ReplyColumnCache = new Map();
    const reportReplyScope = createReplySortScope(request);
    let replyAccount: string | undefined;
    let expandedRunningScope: string | undefined;

    function runningScope() {
        const { host, project, history, source } = browse.filters.state;
        return JSON.stringify([snapshot().accountScope, host, project, history, source]);
    }

    function runningFold(
        columns: BoardModel["columns"],
        searching: boolean,
    ): BoardModel["runningFold"] {
        const count = columns.find(({ state }) => state === "in_progress")?.sessions.length ?? 0;
        const remaining = count - 5;
        if (
            expandedRunningScope &&
            (expandedRunningScope !== runningScope() || (!searching && remaining <= 0))
        )
            expandedRunningScope = undefined;
        if (searching || remaining <= 0) return;
        return {
            remaining,
            expanded: expandedRunningScope !== undefined,
            toggle() {
                if (filtersLocked()) return;
                expandedRunningScope = expandedRunningScope ? undefined : runningScope();
                render();
            },
        };
    }

    function boardModel(): BoardModel {
        const data = displaySnapshot();
        const { matching } = browse.filters.view;
        if (replyAccount !== data.accountScope) replyColumns.clear();
        replyAccount = data.accountScope;
        const { columns, unplaced } = groupSessionColumns(data, matching, replyColumns);
        reportReplyScope(data.accountScope, columns);
        const searching = browse.filters.searching();
        return {
            columns,
            runningFold: runningFold(columns, searching),
            archiveChanges: changes.archives.pending,
            recovering: new Set(data.recoveringSessions?.map(({ id }) => id)),
            hiddenColumn: inProgressHidden.enabled() ? "in_progress" : undefined,
            unplaced,
            summaryCount: browse.filters.view.summaries.length,
            searching,
            busy: busy(),
            get selectedId() {
                return preview()?.selectedId;
            },
            savingSessionId: movingId(),
            stale: readError.value !== null || Boolean(data.offline),
            allProjects: browse.filters.state.project === "all",
            allHosts: browse.filters.state.host === "all",
            allSources: browse.filters.state.source === "all",
        };
    }

    const render = (resetState: string | null = null, withdrawn = false) => {
        if ((!visible.value && !withdrawn) || lifetime.signal.aborted || dragActive()) return;
        browse.filters.update(displaySnapshot(), snapshot(), readError.value !== null);
        board.update(boardModel(), resetState);
        health.render();
    };
    const readsLocked = () => savingNow();

    function invalidateSnapshot() {
        reading?.controller.abort();
        reading = undefined;
    }

    function reportReadError(cause: unknown) {
        if (lifetime.signal.aborted) return;
        readError.value = diagnosticText(cause);
        sessionLinks?.update();
        render();
    }

    function withdrawsSessions(next: BoardSnapshot, keepRecovering = false) {
        const recovery = new Set(next.recoveringSessions?.map(({ id }) => id));
        const removed = (previous: BoardSession[], current: BoardSession[]) => {
            const remaining = new Map(current.map((card) => [card.id, card]));
            return previous.some((card) => {
                if (keepRecovering && recovery.has(card.id)) return false;
                const row = remaining.get(card.id);
                return (
                    !matchesSession(card, row) || (card.canOpen !== false && row?.canOpen === false)
                );
            });
        };
        return (
            removed(snapshot().sessions, next.sessions) ||
            removed(snapshot().archivedSessions ?? [], next.archivedSessions ?? []) ||
            snapshot().recoveringSessions?.some(({ id }) => !recovery.has(id)) === true
        );
    }

    function withdrawRevokedAccess() {
        const displayed = accepted.value;
        if (!displayed || displayed.offline) return;
        const current = transport.currentAccess?.(displayed);
        if (!current) return;
        const next = { ...empty, ...current };
        if (current.offline || current.accountScope !== displayed.accountScope) {
            invalidateSnapshot();
            replaceAccount(next);
        } else if (withdrawsSessions(next)) {
            invalidateSnapshot();
            applySnapshot(next);
        }
    }

    function acceptSnapshot(next: BoardSnapshot) {
        const { accountScope, offline } = snapshot();
        const accountChanged =
            accountScope !== undefined &&
            next.accountScope !== undefined &&
            accountScope !== next.accountScope;
        const offlineChanged = (offline === true) !== (next.offline === true);
        const replaceBoard = accountChanged || offlineChanged;
        if (readsLocked() && !replaceBoard && !withdrawsSessions(next)) return;
        readError.value = null;
        if (replaceBoard) replaceAccount(next);
        else applySnapshot(next);
    }

    async function readSnapshot(signal: AbortSignal) {
        try {
            const next = (await request(
                "/api/sessions",
                undefined,
                undefined,
                signal,
            )) as BoardSnapshot;
            if (signal.aborted || lifetime.signal.aborted) return;
            acceptSnapshot(next);
        } catch (cause) {
            if (signal.aborted) return;
            withdrawRevokedAccess();
            if (!readsLocked()) reportReadError(cause);
        }
    }

    function load() {
        if (lifetime.signal.aborted) return Promise.resolve();
        if (reading) return reading.promise;
        const controller = new AbortController();
        const promise = readSnapshot(controller.signal).finally(() => {
            if (reading?.controller === controller) reading = undefined;
        });
        reading = { promise, controller };
        return promise;
    }

    const reload = () => {
        invalidateSnapshot();
        return load();
    };

    async function syncHistory(mode: "start" | "stop" | "resume") {
        const { accountScope, cloudEnabled } = snapshot();
        if (!accountScope || !cloudEnabled || syncPending.value) return;
        cloudSettingError.value = "";
        syncPending.value = true;
        try {
            await request("/api/cloud-sync", { accountScope, mode });
            await reload();
        } catch (error) {
            if (!lifetime.signal.aborted && snapshot().accountScope === accountScope) {
                cloudSettingError.value = diagnosticText(error);
                announce(cloudSettingError.value, true);
            }
        } finally {
            syncPending.value = false;
        }
    }

    async function toggleCloudWorkspace(event: Event) {
        const input = event.currentTarget as HTMLInputElement;
        const { accountScope, cloudEnabled } = snapshot();
        if (!accountScope || cloudEnabled === undefined || cloudSettingPending.value || busy()) {
            input.checked = cloudEnabled === true;
            return;
        }
        cloudSettingError.value = "";
        cloudSettingPending.value = true;
        try {
            await request("/api/cloud-workspace", { accountScope, enabled: input.checked });
            await reload();
        } catch (error) {
            if (!lifetime.signal.aborted) cloudSettingError.value = diagnosticText(error);
        } finally {
            cloudSettingPending.value = false;
            input.checked = snapshot().cloudEnabled === true;
        }
    }

    async function requestRefresh() {
        if (refreshing.value) return;
        refreshing.value = true;
        try {
            render();
            await request("/api/refresh", {});
            await reload();
            if (lifetime.signal.aborted) return;
            if (readError.value) announce(() => feedbackText("refresh"), true);
            await desktopResults?.retryLost();
        } catch (cause) {
            reportReadError(cause);
            announce(() => feedbackText("refresh"), true);
        } finally {
            refreshing.value = false;
        }
    }

    const dialogClosed = () => {
        updateFilterLock();
        void load();
    };
    const page = {
        snapshot,
        request,
        announce,
        busy,
        invalidateSnapshot,
        render,
        load,
        updateFilterLock,
    };
    const dialog = { ...page, dialogClosed, locked: filtersLocked, saving: savingNow };

    function applySnapshot(next: BoardSnapshot) {
        if (next.accountScope && !accepted.value?.accountScope)
            browse.filters.restore(next.accountScope);
        const withdrawn = !visible.value && withdrawsSessions(next, true);
        if (dragActive() && withdrawsSessions(next)) board.drag.cancel();
        accepted.value = next;
        if (notice.value && !currentNotice()) dismissNotice();
        observedAt = performance.now();
        sessionLinks?.update();
        archive.update();
        preview()?.update(displaySnapshot().sessions);
        newTarget.update(next);
        assignment.update();
        render(null, withdrawn);
    }

    const unmount = () => {
        if (accepted.value?.accountScope) browse.filters.remember(accepted.value.accountScope);
        stopResults?.();
        stopChanges();
        stopNativeChanges();
        unmountResults?.();
        lifetime.abort();
        invalidateSnapshot();
        window.clearInterval(poll);
        board.drag.cancel();
        pluginUpdate.dispose();
        board.unmount();
    };

    const hideKey = "codex-enhancer:hide-in-progress";
    const hidden = ref(
        entry !== "mcp" && tryBrowserStorage(() => localStorage.getItem(hideKey)) === "true",
    );
    const showingRunningMatches = ref(false);
    const inProgressHidden = {
        enabled: () => hidden.value && !showingRunningMatches.value,
        revealMatches() {
            if (!inProgressHidden.enabled() || filtersLocked() || !browse.filters.searching())
                return;
            showingRunningMatches.value = true;
            render();
            board.revealMatches("in_progress");
            browse.filters.searchInput.value?.focus({ preventScroll: true });
        },
        toggle(persist = true) {
            if (entry === "mcp" || filtersLocked()) return;
            hidden.value = !inProgressHidden.enabled();
            showingRunningMatches.value = false;
            render();
            if (!hidden.value && browse.filters.searching()) board.revealMatches();
            if (persist)
                tryBrowserStorage(() => localStorage.setItem(hideKey, String(hidden.value)));
        },
    };
    const browse = createBoardBrowse(
        rootNode,
        {
            ...page,
            snapshot: displaySnapshot,
            locked: filtersLocked,
            changed() {
                if (!browse.filters.searching()) showingRunningMatches.value = false;
                render();
                board.revealMatches();
            },
            async loadActiveCloudPage() {
                const { accountScope } = snapshot();
                if (!accountScope) return;
                announce("");
                try {
                    await request("/api/cloud-active-page", { accountScope });
                    if (snapshot().accountScope === accountScope) await reload();
                } catch (error) {
                    if (!lifetime.signal.aborted && snapshot().accountScope === accountScope)
                        announce(diagnosticText(error), true);
                }
            },
        },
        filterMemory,
    );
    const health = createBoardHealth(byId("health-details"), byId("health-detail-list"), {
        ...page,
        load: reload,
        selectedHost: browse.filters.selectedHost,
        workOnly: () => !browse.filters.includesCodex(),
        selectedHostLabel: browse.filters.selectedHostLabel,
        catalog: browse.catalog,
        date,
        readState: () => ({
            error: readError.value && readText(readError.value),
            loaded: accepted.value !== undefined,
        }),
    });
    const nativeConnections = () => snapshot().health.nativeConnections === true;
    let openingConnectionSettings = false;
    async function openConnectionSettings() {
        if (openingConnectionSettings || filtersLocked() || !nativeConnections()) return;
        openingConnectionSettings = true;
        try {
            const result = (await request("/api/ssh-setup", {})) as { opened?: boolean };
            if (result.opened === true) announce(() => feedbackText("remote"));
        } catch (error) {
            if (!lifetime.signal.aborted) announce(diagnosticText(error), true);
        } finally {
            openingConnectionSettings = false;
            void load();
        }
    }
    const archive = createBoardArchive({
        windowRequest: transport,
        ...page,
        announce,
        dismissNotice,
        displaySnapshot,
        changes,
        project: browse.projectPresentation,
        date,
        dragActive,
        editorOpen,
        ...(desktopResults && { desktopResults }),
    });
    function sessionCommands(live: BoardSession) {
        const status = archive.cardActions(live);
        function submit() {
            if (lifetime.signal.aborted || readError.value) return;
            void archive.submitCard(live);
        }
        return {
            url: currentSessionLink(live.id),
            reason:
                status.progress ??
                status.archiveMessage ??
                (live.archiveReason && displayDiagnostic(live.archiveReason)),
            archive: status.canSubmit ? submit : undefined,
        };
    }
    function unavailable(card: BoardSession) {
        return (
            readError.value ||
            snapshot().offline ||
            card.archived ||
            card.canOpen === false ||
            lifetime.signal.aborted
        );
    }
    conversation?.bindTools?.((id) => {
        let selected = id ? sessionById(id) : undefined;
        return (target, update) =>
            watchEffect(
                () => {
                    const data = snapshot();
                    const rows = data.sessions.filter(
                        (row) =>
                            (row.threadId ?? row.id) === target.threadId &&
                            ("cloud" in target
                                ? row.cloudSource === "work"
                                : !row.cloudSource && (row.hostId ?? "local") === target.hostId),
                    );
                    const live = rows.length === 1 ? rows[0] : undefined;
                    if (!id && !selected && live) selected = live;
                    if (
                        !live ||
                        !selected ||
                        !matchesSession(selected, live) ||
                        unavailable(live)
                    ) {
                        update({});
                        return;
                    }
                    update(sessionCommands(live));
                },
                { flush: "sync" },
            );
    });
    function accept(session: BoardSession) {
        const data = snapshot();
        accepted.value = {
            ...data,
            sessions: data.sessions.map((row) => (matchesSession(session, row) ? session : row)),
        };
    }

    const edits = createBoardEdits(root, () => byId("project-filter"), openEditor, {
        ...page,
        changes,
        accept,
        dictate,
        ...(assistance.polish && { polish: assistance.polish }),
        canOpenEditor: (session) => archive.cardActions(session).canOpenEditor,
        canAdjust: (session) =>
            archive.cardActions(session).canAdjust &&
            !changes.busy(snapshot().accountScope, session),
    });
    const titles =
        openConversation && assistance.titles
            ? createTitleEdits(root, lifetime.signal, assistance.titles, {
                  ...page,
                  accept,
                  changes,
                  cloud: edits.rename,
                  canEdit: (card) =>
                      !readError.value &&
                      !editorOpen() &&
                      !dragActive() &&
                      archive.cardActions(card).canOpenEditor &&
                      !snapshot().recoveringSessions?.some((row) => row.id === card.id),
              })
            : undefined;
    const newTarget = createBoardNewTarget(byId("new-target"), byId("draft-recovery"), {
        ...dialog,
        browse,
        setCreating: (value) => {
            creating.value = value;
        },
        dragActive,
        editorOpen,
    });
    const assignment = createProjectAssignment(byId("project-assignment"), {
        ...dialog,
        projects: () => snapshot().projectCatalog.items,
        changes,
        accept,
    });
    const sessionLinks = entry === "mcp" ? undefined : createSessionLinkCopy(root, lifetime.signal);
    const board = mountColumns();
    const unmountResults = desktopResults?.mount(
        () =>
            root.isConnected &&
            root.checkVisibility() &&
            !(rootNode instanceof ShadowRoot && rootNode.host.closest("[inert]")) &&
            !document.hidden &&
            document.hasFocus() &&
            !root.querySelector("dialog[open], #recent-results-list:popover-open"),
    );
    const recent = () => {
        const account = desktopResults?.active.value;
        return account?.scope === snapshot().accountScope ? account : undefined;
    };
    const stopResults =
        desktopResults &&
        watch([() => desktopResults.active.value, () => recent()?.entries.value], () => {
            if (recent()?.bubble.value) dismissNotice();
            archive.update();
            render();
        });
    const stopChanges = watch([changes.entries, changes.projects, changes.nativeRevision], () => {
        preview()?.update(displaySnapshot().sessions);
        render();
    });
    const stopNativeChanges = watch(changes.nativeRevision, () => {
        withdrawRevokedAccess();
        if (!lifetime.signal.aborted) void reload();
    });
    const pluginUpdate = createPluginUpdate(request);
    browse.filters.update(displaySnapshot(), snapshot(), readError.value !== null);
    function checkSnapshot() {
        const data = accepted.value;
        if (
            subscribedChanges &&
            data?.accountScope &&
            !data.offline &&
            data.health.connected !== false &&
            !readError.value &&
            performance.now() - observedAt < 12000
        )
            return;
        void load();
    }
    let poll: number | undefined = window.setInterval(checkSnapshot, 4000);
    function setVisible(next: boolean) {
        if (lifetime.signal.aborted || visible.value === next) return;
        visible.value = next;
        if (!next) dismissNotice();
        window.clearInterval(poll);
        poll = next ? window.setInterval(checkSnapshot, 4000) : undefined;
        pluginUpdate.setVisible(next);
        if (next) {
            render();
            void reload();
        } else board.drag.cancel();
    }
    window.addEventListener(
        "beforeunload",
        (event) => {
            if (!movingId()) return;
            event.preventDefault();
            event.returnValue = "";
        },
        { signal: lifetime.signal },
    );
    if (entry === "web") {
        window.addEventListener("offline", reload, { signal: lifetime.signal });
        window.addEventListener("online", reload, { signal: lifetime.signal });
    }
    if (initial) applySnapshot(initial);
    else void load();

    function revealResult(session: BoardSession) {
        const running = session.state === "in_progress";
        if (!running || !browse.filters.view.matching.some((row) => row.id === session.id))
            browse.filters.showActiveSession();
        if (!running) return;
        if (inProgressHidden.enabled()) inProgressHidden.toggle(false);
        if (!root.querySelector(cardSelector(session.id))) {
            expandedRunningScope = runningScope();
            render();
        }
    }

    async function locateResult(id: string) {
        const session = sessionById(id);
        if (!session || session.archived) return false;
        const find = () => root.querySelector<HTMLElement>(`${cardSelector(id)} .card-title`);
        if (!find() || (session.state === "in_progress" && inProgressHidden.enabled())) {
            if (filtersLocked()) return false;
            revealResult(session);
        }
        await nextTick();
        return focusResultCard(find());
    }

    function focusResultCard(title: HTMLElement | null) {
        if (!title?.isConnected || lifetime.signal.aborted) return false;
        const unplaced = title.closest<HTMLDetailsElement>("details.unplaced");
        if (unplaced) unplaced.open = true;
        title.focus({ preventScroll: true });
        title.scrollIntoView({ block: "nearest", inline: "nearest" });
        return true;
    }

    return {
        unmount,
        polishScope: () => snapshot().accountScope ?? "",
        setVisible,
        requestRefresh,
        refreshing: () => refreshing.value,
        busy,
        dialogClosed,
        newTarget,
        assignment,
        health,
        filters: browse.filters,
        inProgressHidden,
        pluginUpdate,
        sshSettings: { available: nativeConnections, open: openConnectionSettings },
        archiveHistory: archive.history,
        summaryArchive: {
            press: archive.press,
            submit: archive.click,
            status: archive.cardActions,
        },
        cloudIssues: () => snapshot().cloudIssues,
        cloudLoading: () => snapshot().cloudLoading === true,
        cloudWorkspace: {
            enabled: () => snapshot().cloudEnabled,
            pending: () => cloudSettingPending.value,
            error: () => readText(cloudSettingError.value),
            toggle: toggleCloudWorkspace,
            syncHistory,
            syncPending: () => syncPending.value,
            progress: () => snapshot().cloudSync,
        },
        recent,
        currentNotice,
        dismissNotice,
        locateResult,
        announce,
        preview: {
            dependencies: {
                read: (id: string, signal: AbortSignal) =>
                    request("/api/preview-reply", { id }, undefined, signal),
                openSession,
                openLink,
                canDismiss: () => !board.drag.suppressesClick,
                canRead: (session: PreviewSession) => {
                    const current = sessionById(session.id);
                    return (
                        matchesSession(session, current) &&
                        current?.canOpen !== false &&
                        !sessionActionBlocked(session.id) &&
                        !creatingNow()
                    );
                },
            },
            root: rootNode,
        },
        projects: {
            request,
            selectedHost: browse.filters.selectedHost,
            locked: filtersLocked,
            refreshed: reload,
            showProjection(projection?: ProjectProjection) {
                if (!lifetime.signal.aborted)
                    changes.showProjects(snapshot().accountScope, projection);
            },
        },
    };
}
