import { ref } from "vue";
import type { SortPreference } from "../extensions/archive.js";
import type { PriorityEdit } from "../extensions/priority-types.js";
import type { TodoCard } from "../extensions/todo/types.js";
import { createBoardArchive } from "./archive/controls";
import { type CatalogProject, type HostIdentity, mountBoardBrowse } from "./browse/scope";
import { type BoardModel, mountBoard } from "./columns";
import { createBoardNewSession } from "./connection/new/session";
import { createBoardNewTarget } from "./connection/new/target";
import { mountProjectAssignment } from "./connection/project-assignment";
import { mountConnectionSettings } from "./connection/settings";
import { createBoardEdits, type OpenEditor } from "./edit/edits";
import { createBoardHealth } from "./health/banner";
import { type BoardHealth, createBoardHealthReports } from "./health/report";
import { mountPluginUpdate } from "./plugin-update";
import { createBoardSessionReader, type PreviewHandle } from "./preview/reader";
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
    preview: () => PreviewHandle | null,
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
    const saving = ref(false);
    const creating = ref(false);

    function byId<Element extends HTMLElement>(id: string): Element {
        const element = root.querySelector(`#${id}`);
        if (!element) throw new Error(`缺少看板元素 ${id}`);
        return element as Element;
    }

    const snapshot = () => data;
    const savingNow = () => saving.value;
    const creatingNow = () => creating.value;
    const setSaving = (value: boolean) => {
        saving.value = value;
    };
    const busy = () => saving.value || creating.value;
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
                setSaving,
            },
        );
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
                          if (!creating.value)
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
                createTodo: newTarget.open,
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
                (saving.value && !movingId()) ||
                creating.value ||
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
        return {
            columns: columns.filter(({ state }) => state !== hidden),
            unread: unread(),
            unplaced,
            legacyMode: data.legacyMode === true,
            busy: busy(),
            get selectedId() {
                return preview()?.selectedId;
            },
            savingSessionId: movingId(),
            todo: todos.model(sorted),
        };
    }

    const render = (resetState: string | null = null) => {
        if (lifetime.signal.aborted || dragActive() || editorOpen()) return;
        browse.filters.update(data, hiddenColumn());
        board.update(boardModel(), resetState);
        health.render();
    };
    const load = (): Promise<void> =>
        lifetime.signal.aborted ? Promise.resolve() : refresh.load();
    const reload = () => {
        invalidateSnapshot();
        return load();
    };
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

    function applySnapshot(next: BoardSnapshot) {
        data = next;
        archive.updateBoard(next);
        updateConnectionSettings();
        preview()?.update(next.sessions);
        newSession.update(next);
        todos.update();
        render();
    }

    function mountRefresh(replaceAccount: (snapshot: BoardSnapshot) => void, loaded: boolean) {
        return mountBoardRefresh(
            byId("refresh"),
            {
                ...page,
                locked: () => saving.value || filtersLocked(),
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
    const reader = createBoardSessionReader(preview, {
        ...page,
        sessions: () => data.sessions,
        dragSuppressesClick: () => board.drag.suppressesClick,
        savingWithoutMove: () => saving.value && !movingId(),
        creating: creatingNow,
        movingId,
    });
    const reports = createBoardHealthReports({
        snapshot,
        selectedHost: () => browse.filters.state.host,
        selectedHostLabel: () => browse.filters.view.hostLabel,
        catalog: browse.catalog,
        date,
        readError: () => refresh.error,
    });
    const health = createBoardHealth(byId("health-details"), byId("health-detail-list"), {
        ...page,
        reports,
        selectedHost: () => browse.filters.state.host,
        readState: () => refresh,
        date,
    });
    const updateConnectionSettings = mountConnectionSettings(byId("ssh-settings"), {
        ...page,
        locked: filtersLocked,
        available: () => data.health.nativeConnections === true,
    });
    const archive = createBoardArchive({
        ...page,
        project: browse.projectPresentation,
        date,
        dragActive,
        editorOpen,
    });
    const edits = createBoardEdits(root, () => byId("host-filter"), openEditor, {
        ...page,
        setSaving,
        canAdjust: (session) => archive.cardActions(session).canAdjust,
    });
    const newSession = createBoardNewSession(byId("draft-recovery"), {
        ...page,
        setCreating: (value) => {
            creating.value = value;
        },
        dragActive,
        editorOpen,
    });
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
    const newTarget = createBoardNewTarget(
        byId("new-target"),
        byId("new-host"),
        byId("new-project"),
        {
            ...page,
            dialogClosed,
            scope: () => browse.filters.state,
            catalog: browse.catalog,
            locked: filtersLocked,
            saving: savingNow,
            canCreateProject: newSession.canCreateProject,
            create: newSession.create,
            todo: todos,
        },
    );
    const assignment = mountAssignment();
    const board = mountColumns();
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

    return {
        unmount,
        busy,
        newSession,
        dialogClosed,
        newTarget,
        health,
        archiveHistory: archive.history,
        preview: {
            dependencies: reader.dependencies,
            root: root.getRootNode() as ShadowRoot | Document,
        },
        projects: {
            request,
            selectedHost: () => browse.filters.state.host,
            locked: filtersLocked,
            refreshed: reload,
        },
    };
}
