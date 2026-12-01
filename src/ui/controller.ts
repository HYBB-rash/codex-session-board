import type { SortPreference } from "../extensions/archive.js";
import type { PriorityEdit } from "../extensions/priority-types.js";
import type { TodoCard } from "../extensions/todo/types.js";
import { mountBoardArchive } from "./archive/controls";
import { type CatalogProject, type HostIdentity, mountBoardBrowse } from "./browse/scope";
import { type BoardModel, mountBoard } from "./columns";
import { mountBoardNewSession } from "./connection/new/session";
import { mountBoardNewTarget } from "./connection/new/target";
import { mountProjectAssignment } from "./connection/project-assignment";
import { mountConnectionSettings } from "./connection/settings";
import { createBoardEdits, type OpenEditor } from "./edit/edits";
import { mountBoardHealth } from "./health/banner";
import { type BoardHealth, createBoardHealthReports } from "./health/report";
import { mountPluginUpdate } from "./plugin-update";
import { mountBoardSessionReader } from "./preview/reader";
import { mountProjectManager } from "./projects/mount";
import { mountBoardRefresh } from "./refresh";
import { type BoardSession, sessionDate as date } from "./session";
import { createColumnSortSave, groupSessionColumns } from "./sorting";
import { createBoardTodos } from "./todos";

export interface BoardSnapshot {
    accountScope?: string;
    states: Record<string, string>;
    sessions: BoardSession[];
    archivedSessions?: BoardSession[];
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
    legacyMode?: boolean;
    fourColumns?: boolean;
    pendingDrafts?: { project: string; requestId: string }[];
    columnSorts?: Record<string, SortPreference>;
    todoSupported?: boolean;
    todos?: TodoCard[];
    todoHandoffs?: Record<string, string>;
}

export type BoardRequest = (path: string, body?: object, origin?: HTMLElement) => Promise<unknown>;

export interface BoardWritePorts {
    announce(message: string, error?: boolean): void;
    busy(): boolean;
    render(): void;
    invalidateSnapshot(): void;
    load(): Promise<void>;
}

export interface BoardConversation {
    open(id: string, origin?: HTMLElement): Promise<boolean>;
    close(): void;
}

export function startBoardPage(
    root: HTMLElement,
    openEditor: OpenEditor,
    transport: BoardRequest,
    replaceAccount: (snapshot: BoardSnapshot) => void,
    initial?: BoardSnapshot,
    openConversation?: BoardConversation["open"],
    entry = openConversation ? "desktop" : "web",
) {
    const lifetime = new AbortController();
    let data: BoardSnapshot = {
        states: {},
        sessions: [],
        health: {},
        projectCatalog: { loaded: false, items: [] },
    };
    let saving = false;
    let creating = false;

    function byId<Element extends HTMLElement>(id: string): Element {
        const element = root.querySelector(`#${id}`);
        if (!element) throw new Error(`缺少看板元素 ${id}`);
        return element as Element;
    }

    const snapshot = () => data;
    const savingNow = () => saving;
    const creatingNow = () => creating;
    const setSaving = (value: boolean) => {
        saving = value;
    };
    const busy = () => saving || creating;
    const editorOpen = () => byId<HTMLDialogElement>("editor").open;
    const dragActive = (): boolean => Boolean(board.drag.source);
    const movingId = () => edits.savingId;
    const invalidateSnapshot = () => {
        refresh.invalidate();
    };
    const request: BoardRequest = async (path, body, origin) => {
        lifetime.signal.throwIfAborted();
        if (body !== undefined) updateFilterLock();
        const result = await transport(path, body, origin);
        lifetime.signal.throwIfAborted();
        return result;
    };

    function mountReader() {
        return mountBoardSessionReader(byId("reply-preview"), {
            ...page,
            sessions: () => data.sessions,
            dragSuppressesClick: () => board.drag.suppressesClick,
            savingWithoutMove: () => saving && !movingId(),
            creating: creatingNow,
            movingId,
        });
    }

    function mountHealth() {
        return mountBoardHealth(
            {
                banner: byId("health"),
                summary: byId("health-summary"),
                more: byId("health-more"),
                detail: byId("health-details"),
                list: byId("health-detail-list"),
                recheck: byId("health-recheck"),
                detailHelp: byId("health-help"),
                connectionHelp: byId("connection-help"),
                recovery: byId("connection-recovery"),
                recoveryRecheck: byId("connection-recheck"),
            },
            {
                ...page,
                reports,
                selectedHost: () => browse.filters.state.host,
                readState: () => refresh,
                date,
            },
        );
    }

    function mountArchive(): ReturnType<typeof mountBoardArchive> {
        return mountBoardArchive(byId("archive-history"), {
            ...page,
            project: browse.projectPresentation,
            date,
            dragActive,
            editorOpen,
        });
    }

    function mountNewSession() {
        return mountBoardNewSession(
            {
                button: byId("new-session"),
                recoveryDialog: byId("draft-recovery"),
                recoveryMessage: byId("draft-message"),
                recoveryRetry: byId("draft-retry"),
                recoveryRestart: byId("draft-restart"),
            },
            {
                ...page,
                saving: savingNow,
                creating: creatingNow,
                setCreating: (value) => {
                    creating = value;
                },
                dragActive,
                editorOpen,
            },
        );
    }

    function mountNewTarget() {
        return mountBoardNewTarget(
            {
                button: byId("new-session"),
                dialog: byId("new-target"),
                form: byId("new-target-form"),
                title: byId("new-target-title"),
                projectLabel: byId("new-project-label"),
                host: byId("new-host"),
                project: byId("new-project"),
                submit: byId("new-target-open"),
                hint: byId("new-target-hint"),
            },
            {
                ...page,
                scope: () => browse.filters.state,
                catalog: browse.catalog,
                locked: filtersLocked,
                saving: savingNow,
                creating: creatingNow,
                canCreateProject: newSession.canCreateProject,
                create: newSession.create,
                todo: todos,
            },
        );
    }

    function mountAssignment() {
        return mountProjectAssignment(
            {
                dialog: byId("project-assignment"),
                form: byId("assignment-form"),
                thread: byId("assignment-thread"),
                project: byId("assignment-project"),
                error: byId("assignment-error"),
                cancel: byId("assignment-cancel"),
                save: byId("assignment-save"),
            },
            {
                ...page,
                projects: () => data.projectCatalog.items,
                projectLabel: browse.catalog.projectLabel,
                locked: filtersLocked,
                saving: savingNow,
                creating: creatingNow,
                setSaving,
            },
        );
    }

    function mountProjects() {
        return mountProjectManager(byId("project-manager-slot"), {
            ...page,
            button: byId("manage-projects"),
            selectedHost: () => browse.filters.state.host,
            locked: filtersLocked,
            refreshed: reload,
        });
    }

    function mountBooleanPreference(
        id: string,
        name: string,
        display: (button: HTMLButtonElement, enabled: boolean) => void,
    ) {
        const button = root.querySelector<HTMLButtonElement>(`#${id}`);
        if (!button) return () => false;
        const key = `codex-enhancer:${name}`;
        let enabled = false;
        try {
            enabled = localStorage.getItem(key) === "true";
        } catch {
            enabled = false;
        }
        display(button, enabled);
        button.addEventListener(
            "click",
            () => {
                if (filtersLocked()) return;
                enabled = !enabled;
                display(button, enabled);
                render();
                try {
                    localStorage.setItem(key, String(enabled));
                } catch {
                    return;
                }
            },
            { signal: lifetime.signal },
        );
        return () => enabled;
    }

    async function savePriority(edit: Omit<PriorityEdit, "accountScope">) {
        const accountScope = data.accountScope;
        if (!accountScope || !openConversation || filtersLocked()) return false;
        try {
            await request("/api/priority", { ...edit, accountScope });
            announce("已保存优先级");
            return true;
        } catch (error) {
            announce(error instanceof Error ? error.message : String(error), true);
            return false;
        } finally {
            await reload();
        }
    }

    function mountColumns(): ReturnType<typeof mountBoard> {
        const saveSort = createColumnSortSave({
            ...page,
            canChange: canChangeColumnSort,
            setSaving,
        });
        return mountBoard(
            {
                viewport: byId("board-viewport"),
                unplaced: byId("unplaced"),
                jump: byId("jump"),
                filters: byId("board-filters"),
            },
            {
                date,
                project: browse.projectPresentation,
                actions: archive.cardActions,
                canSort: canChangeColumnSort,
                saveSort,
                canAssign: assignment.canAssign,
                nativeConversation: openConversation !== undefined,
                openCard: openConversation
                    ? (session, _focus, origin) => {
                          if (!creating)
                              void reader.openSession(session.id, (id) =>
                                  openConversation(id, origin),
                              );
                      }
                    : reader.openReply,
                edit: edits.open,
                assign: assignment.open,
                archive: archive.submitCard,
                restorePlacement: archive.restorePlacement,
                editorOpen,
                announce,
                move: edits.move,
                refresh: render,
                createTodo: newTarget.openTodo,
                editTodo: todos.edit,
                runTodo: todos.run,
                deleteTodo: todos.remove,
                savePriority,
            },
        );
    }

    const announce = (message: string, error = false) => {
        if (lifetime.signal.aborted) return;
        const feedback = byId("feedback");
        feedback.textContent = message;
        feedback.className = error ? "feedback error" : "feedback";
    };
    const canChangeColumnSort = () => !busy() && !dragActive() && !editorOpen();
    const filtersLocked = (): boolean =>
        Boolean(
            dragActive() ||
                (saving && !movingId()) ||
                creating ||
                editorOpen() ||
                root.querySelector(
                    "#new-target[open], #draft-recovery[open], #project-assignment[open]",
                ),
        );
    const updateFilterLock = () => {
        if (!lifetime.signal.aborted) browse.filters.updateLock();
    };

    function unread() {
        const selectedHost = browse.filters.state.host;
        return (
            !browse.catalog.hostSessions(selectedHost).length &&
            reports().some(
                (host) => (selectedHost === "all" || host.key === selectedHost) && !host.lastRead,
            )
        );
    }

    function boardModel(): BoardModel {
        const { visible } = browse.filters.view;
        const sorted = prioritySort();
        const { columns, unplaced } = groupSessionColumns(
            data,
            visible,
            data.fourColumns === true,
            sorted,
        );
        const hidden = hiddenColumn();
        const preview = reader.preview;
        return {
            columns: columns.filter(({ state }) => state !== hidden),
            unread: unread(),
            unplaced,
            legacyMode: data.legacyMode === true,
            saving,
            creating,
            get selectedId() {
                return preview.selectedId;
            },
            savingSessionId: movingId(),
            todo: todos.model(sorted),
        };
    }

    const render = (resetState: string | null = null) => {
        if (lifetime.signal.aborted || dragActive() || editorOpen()) return;
        browse.filters.update(data, hiddenColumn());
        newTarget.update();
        board.update(boardModel(), resetState);
        health.render();
    };
    const load = (): Promise<void> =>
        lifetime.signal.aborted ? Promise.resolve() : refresh.load();
    const reload = () => {
        invalidateSnapshot();
        return load();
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

    function applySnapshot(next: BoardSnapshot) {
        data = next;
        archive.updateBoard(next);
        updateConnectionSettings();
        reader.preview.update(next.sessions);
        newSession.update(next);
        todos.update();
        render();
    }

    function mountRefresh(replaceAccount: (snapshot: BoardSnapshot) => void, loaded: boolean) {
        return mountBoardRefresh(
            byId("refresh"),
            {
                ...page,
                locked: () => saving || filtersLocked(),
                renderHealth: () => {
                    if (!lifetime.signal.aborted) health.render();
                },
                currentScope: () => data.accountScope,
                received: (next, accountChanged) => {
                    if (lifetime.signal.aborted) return;
                    if (accountChanged) replaceAccount(next);
                    else applySnapshot(next);
                },
            },
            loaded,
        );
    }

    const unmount = () => {
        lifetime.abort();
        refresh.invalidate();
        window.clearInterval(poll);
        board.drag.cancel();
        stopPluginUpdate();
        reader.preview.unmount();
        projects.unmount();
        archive.unmount();
        board.unmount();
        browse.filters.unmount();
    };

    const inProgressHidden = mountBooleanPreference(
        "in-progress-visibility",
        "hide-in-progress",
        (button, hidden) => {
            button.textContent = hidden ? "显示进行中" : "隐藏进行中";
        },
    );
    const hiddenColumn = () => (inProgressHidden() ? "in_progress" : undefined);
    const prioritySort = mountBooleanPreference(
        "priority-sort",
        `priority-sort:${entry}`,
        (button, enabled) => {
            button.setAttribute("aria-pressed", String(enabled));
        },
    );
    const browse = mountBoardBrowse(byId("board-filters"), byId("filter-scope"), {
        ...page,
        locked: filtersLocked,
        changed: render,
    });
    const reader = mountReader();
    const reports = createBoardHealthReports({
        snapshot,
        selectedHost: () => browse.filters.state.host,
        selectedHostLabel: () => browse.filters.view.hostLabel,
        catalog: browse.catalog,
        date,
        readError: () => refresh.error,
    });
    const health = mountHealth();
    const updateConnectionSettings = mountConnectionSettings(byId("ssh-settings"), {
        ...page,
        locked: filtersLocked,
        available: () => data.health.nativeConnections === true,
    });
    const archive = mountArchive();
    const edits = createBoardEdits(root, () => byId("host-filter"), openEditor, {
        ...page,
        setSaving,
        canAdjust: (session) => archive.cardActions(session).canAdjust,
    });
    const newSession = mountNewSession();
    const todos = createBoardTodos({
        ...page,
        browse,
        locked: filtersLocked,
        deleted({ id, hostId }) {
            if (data.todos)
                data = {
                    ...data,
                    todos: data.todos.filter((card) => card.id !== id || card.hostId !== hostId),
                };
        },
    });
    const newTarget = mountNewTarget();
    const assignment = mountAssignment();
    const board = mountColumns();
    const projects = mountProjects();
    const stopPluginUpdate = mountPluginUpdate(
        byId("plugin-update"),
        byId("plugin-update-status"),
        request,
    );
    const refresh = mountRefresh(replaceAccount, initial !== undefined);
    browse.filters.update(data);
    const poll = window.setInterval(load, 4000);
    window.addEventListener(
        "beforeunload",
        (event) => {
            if (!movingId()) return;
            event.preventDefault();
            event.returnValue = "";
        },
        { signal: lifetime.signal },
    );
    window.addEventListener("codex-enhancer:todo-changed", reload, { signal: lifetime.signal });
    if (initial) applySnapshot(initial);
    else void load();

    return { unmount };
}
