/// <reference lib="dom" />

import { ipcRenderer, webFrame } from "electron";
import { errorText } from "../error-text.js";
import type { CloudTurnHint } from "../extensions/cloud-activity.js";
import type { ArchiveReply } from "../extensions/desktop/archive-operation.js";
import { cloudArchiveUndone } from "../extensions/desktop/cloud-archive.js";
import {
    cloudGeneration,
    cloudPage,
    observeCloudSubmissions,
    parseCloudDraftTarget,
} from "../extensions/desktop/cloud-composer.js";
import { observeCloudTurn } from "../extensions/desktop/cloud-turn-watch.js";
import {
    cardThread,
    createDesktopConnection,
    type DesktopConnection,
    type HostConnection,
    isCurrentConnection,
    isThreadId,
} from "../extensions/desktop/connection.js";
import { boardNewConversation } from "../extensions/desktop/conversation-route.js";
import {
    type MainConversation,
    mainWatchAnchor,
    observeMainConversation,
    renderedCloudPage,
    stopMainWatch,
    type WatchMainConversation,
} from "../extensions/desktop/main-conversation.js";
import { installAutomaticTitles } from "../extensions/desktop/title-generation.js";
import { afterLocalDraftBinding, isNativeDesktopWindow } from "../extensions/desktop/world.js";
import type { BoardLedger } from "../extensions/ledger.js";
import { type BoardService, type Card, createBoardService } from "../extensions/service.js";
import { readSettings } from "../extensions/settings.js";
import { shell } from "../i18n/shell.js";
import type { LoadedBoardRecords } from "../migration/runtime.js";
import type { NavigationLayout } from "../navigation/contract.js";
import type { SidebarTaskSurface } from "../sidebar/contract.js";
import type { DesktopResults } from "../ui/archive/pilot";
import type { BoardConversation, BoardRequest } from "../ui/controller";
import { createSessionChanges, type SessionChanges } from "../ui/session-changes";
import {
    type CloudBoardPorts,
    createCloudBoard,
    type PendingCloudWrite,
    withCloudBoard,
} from "./board/authority/ports/window.js";
import type { BoardRelayRequest } from "./board/broker.js";
import {
    type CloudConfirmation,
    cloudConfirmationChannel,
    cloudRecordsChangedChannel,
} from "./board/cloud-confirmation.js";
import { fileWatchChannel } from "./board/file-watches.js";
import { createNativeSends } from "./board/native-send.js";
import { bindBoardNavigation } from "./board/navigation.js";
import { observeBoardChanges } from "./board/observation.js";
import { createTaskSidebarBoard, type TaskSidebarBoard } from "./board/task-sidebar.js";
import { createWindowStops, stopButtonThread } from "./board/window-stop.js";
import { startUiHost, type UiHost, type UiHostOptions } from "./host.js";
import { whileActive } from "./requests.js";
import { usesWindowRpc } from "./sidebar-tasks.js";
import { windowArchive } from "./window-archive.js";
import { type WindowRead, windowRpc, windowRpcArguments, windowRpcSource } from "./window-rpc.js";
import { bindWindowStop } from "./window-stop-marker.js";

async function nativeRpc(request?: WindowRead, owner?: string): Promise<unknown> {
    const bind = request ? undefined : bindWindowStop;
    const archive =
        typeof request === "object" && "kind" in request && request.kind === "archive"
            ? windowArchive
            : undefined;
    if (!webFrame) return windowRpc(...windowRpcArguments(request, owner, bind, archive));
    return webFrame.executeJavaScript(windowRpcSource(request, owner, bind, archive));
}

function proof(stage: string, extra: Record<string, unknown> = {}): void {
    ipcRenderer.send("codex-enhancer:proof", { stage, href: location.href, ...extra });
}

export type DesktopBoardAccess = Pick<BoardService, "titleTarget" | "accountScope"> & {
    workVisit(): string | undefined;
};

export type MountBoard = (
    panel: HTMLElement,
    request: BoardRequest,
    close: () => void,
    conversation: BoardConversation,
    recent?: DesktopResults,
    collapse?: () => void,
    changes?: SessionChanges,
    access?: DesktopBoardAccess,
) => () => void;

export type MountTasks = (
    surface: SidebarTaskSurface,
    board: TaskSidebarBoard,
    expand: (origin: HTMLElement) => void,
    watchMain: WatchMainConversation,
    changes: SessionChanges,
) => () => void;
export type ConnectResults = (
    board: BoardService,
    signal: AbortSignal,
    boardRoute: () => string | undefined,
) => DesktopResults;

function listen(signal: AbortSignal, channel: string, receive: (data: unknown) => void) {
    const listener = (_event: unknown, data: unknown) => {
        if (!signal.aborted) receive(data);
    };
    signal.throwIfAborted();
    signal.addEventListener("abort", () => ipcRenderer.removeListener(channel, listener), {
        once: true,
    });
    ipcRenderer.on(channel, listener);
}

function observeDesktop(
    desktop: DesktopConnection,
    board: BoardService,
    sends: ReturnType<typeof createNativeSends>,
    stop: ReturnType<typeof createWindowStops>,
    observeCloud: () => Promise<void>,
    signal: AbortSignal,
): void {
    const observation = observeBoardChanges(board, signal, (error) =>
        proof("board-observation-failed", { error: String(error) }),
    );
    window.addEventListener(
        "codex-enhancer:side-indicator",
        (event) => {
            const id = (event as CustomEvent<unknown>).detail;
            if (typeof id === "string") observation.sideIndicatorChanged(id);
        },
        { signal },
    );
    const receive = (data: unknown) => {
        const packet = desktop.receive(data);
        if (!packet) return;
        sends.receive(packet);
        if (packet.type === "codex-app-server-connection-changed")
            board.sideChatConnectionChanged(packet.hostId, packet.state === "connected");
        if (packet.type === "mcp-notification") observation.changed(packet);
    };
    window.addEventListener(
        "message",
        ({ data, origin, source }) => {
            if (source === window && origin === location.origin) receive(data);
        },
        { signal },
    );
    let buttonClick: MouseEvent | undefined;
    window.addEventListener(
        "click",
        (event) => {
            if (!event.isTrusted) return;
            const button = event
                .composedPath()
                .find((node): node is HTMLButtonElement => node instanceof HTMLButtonElement);
            if (!button) return;
            if (usesWindowRpc()) {
                const thread = stopButtonThread(button);
                if (thread) void stop.check(thread, event.timeStamp);
                return;
            }
            buttonClick = event;
            queueMicrotask(() => {
                if (buttonClick === event && !event.eventPhase) buttonClick = undefined;
            });
        },
        { signal, capture: true },
    );
    window.addEventListener(
        "codex-message-from-view",
        (event) => {
            sends.outgoing(
                (event as CustomEvent<unknown>).detail,
                Boolean(buttonClick?.eventPhase),
            );
        },
        { signal, capture: true },
    );
    listen(signal, "codex_desktop:message-for-view", receive);
    const timer = window.setInterval(() => {
        if (signal.aborted || !isNativeDesktopWindow()) return;
        observation.tick();
        void observeCloud().catch((error: unknown) => {
            if (!signal.aborted) proof("cloud-observation-failed", { error: String(error) });
        });
    }, 4000);
    signal.addEventListener("abort", () => window.clearInterval(timer), { once: true });
}

function connectBoard(
    desktop: DesktopConnection,
    mounted: () => { layout: NavigationLayout; owner?: string } | undefined,
    signal: AbortSignal,
): BoardService {
    function boardCall<Value = unknown>(operation: string, ...args: unknown[]) {
        return whileActive(
            signal,
            () => ipcRenderer.invoke(`codex-enhancer:${operation}`, ...args) as Promise<Value>,
        );
    }

    async function boardWrite(operation: string, ...args: unknown[]): Promise<void> {
        await boardCall(operation, ...args);
    }
    let published: string | undefined;
    signal.addEventListener(
        "abort",
        () => {
            if (published !== undefined)
                ipcRenderer.send("codex-enhancer:board-authority", undefined);
        },
        { once: true },
    );
    return createBoardService(desktop, {
        signal,
        load: (account) => boardCall<LoadedBoardRecords>("board-records", account),
        indexGate: (account, operation) => boardCall("history-index", account, operation),
        loadTaskCache: (account) => boardCall<Card[]>("task-cache", account),
        saveTaskCache: (account, cards) => boardWrite("task-cache", account, cards),
        loadLedger: (account) => boardCall<BoardLedger>("board-ledger", account),
        writeLedger: (account, update) => boardCall("board-ledger", account, update),
        settleLedger: (account, settlement) =>
            boardWrite("board-ledger-settlement", account, settlement),
        projectJournal: (account, value) => boardCall("board-project-journal", account, value),
        settings: async (account) => readSettings(await boardCall("board-config", account)),
        closePage: () => mounted()?.layout.close(),
        preserveBoardOnArchive(owner, target) {
            const page = mounted();
            return page?.owner === owner
                ? page.layout.navigation.protectArchive(target)
                : undefined;
        },
        authority(account) {
            if (signal.aborted) return;
            published = account;
            ipcRenderer.send("codex-enhancer:board-authority", account);
        },
        updateStatus: (start) => boardCall("board-update", start),
        proof(stage, detail) {
            if (!signal.aborted) proof(stage, detail);
        },
    });
}

function relay(board: BoardService, signal: AbortSignal): void {
    listen(signal, "codex-enhancer:board-relay", (value) => {
        const { id, path, body, account } = value as BoardRelayRequest;
        const reply = (result: object) => {
            if (!signal.aborted) ipcRenderer.send("codex-enhancer:board-result", { id, ...result });
        };
        void board.request(path, body, account).then(
            (result) => reply({ value: result }),
            (error: unknown) => reply({ error: errorText(error) }),
        );
    });
}

function bindMainWatch(container: HTMLElement, desktop: DesktopConnection) {
    const id = crypto.randomUUID();
    container.setAttribute(mainWatchAnchor, id);
    void desktop.navigate({ kind: "watch-main-conversation", id }).catch((error: unknown) => {
        if (container.hasAttribute(mainWatchAnchor))
            proof("main-conversation-watch-unavailable", { error: errorText(error) });
    });
    return () => {
        container.removeAttribute(mainWatchAnchor);
        container.dispatchEvent(new Event(stopMainWatch));
    };
}

function bindTaskCloudWatch(
    container: HTMLElement,
    notify: (
        target: Extract<MainConversation, { cloud: true }>,
        hint: CloudTurnHint,
        inspect?: "new" | "running",
    ) => void,
) {
    let visible = false;
    let current: MainConversation | null = null;
    let stopTurn: (() => void) | undefined;

    function update() {
        stopTurn?.();
        stopTurn = undefined;
        if (!visible || !current || !("cloud" in current)) {
            return;
        }
        const target = current;
        const page = renderedCloudPage(target.threadId, container);
        if (!page) {
            return;
        }
        const publish = (hint: CloudTurnHint, inspect?: "new" | "running") => {
            if (
                container.checkVisibility({ visibilityProperty: true }) &&
                renderedCloudPage(target.threadId, container) === page
            )
                notify(target, hint, inspect);
        };
        stopTurn = observeCloudTurn(page, publish, (turnId, previouslyRunning) =>
            publish({ turnId, terminal: true }, previouslyRunning ? "running" : "new"),
        );
    }

    return {
        watch(listener: Parameters<WatchMainConversation>[0]) {
            const stop = observeMainConversation(container, (conversation) => {
                current = conversation;
                update();
                listener(conversation);
            });
            return () => {
                stop();
                current = null;
                update();
            };
        },
        show(next: boolean) {
            visible = next;
            update();
        },
    };
}

async function presentDraft(
    panel: HTMLElement,
    board: BoardService,
    body: object | undefined,
    route: string | undefined,
    close: () => void,
    show: (connection: HostConnection) => Promise<void>,
) {
    if (panel.hasAttribute(boardNewConversation)) throw new Error(shell("openingDraft"));
    const ready = () => panel.removeAttribute(boardNewConversation);
    const finish =
        <Args extends unknown[], T>(action: (...args: Args) => T) =>
        (...args: Args) => {
            ready();
            return action(...args);
        };
    panel.setAttribute(boardNewConversation, "");
    try {
        return await board.createBesideBoard(
            body,
            finish(show),
            route ? { route, close: finish(close) } : undefined,
        );
    } finally {
        ready();
    }
}

function startSessionServices(
    mountBoard: MountBoard,
    mountTasks: MountTasks,
    connectResults: ConnectResults,
    signal: AbortSignal,
): UiHostOptions {
    const stopOwner = crypto.randomUUID();
    const readWindow = (request?: WindowRead) => nativeRpc(request, stopOwner);
    signal.addEventListener(
        "abort",
        () => {
            if (usesWindowRpc()) void readWindow("release-user-stop").catch(() => undefined);
        },
        { once: true },
    );
    const desktop = createDesktopConnection(
        {
            bootstrap: () => ipcRenderer.sendSync("codex_desktop:get-initial-sidebar-bootstrap"),
            async nativeArchive(operation, client) {
                if (!client || !usesWindowRpc() || signal.aborted)
                    return { status: "rejected", message: shell("openInClient") };
                return (await readWindow({
                    ...operation,
                    kind: "archive",
                    client,
                })) as ArchiveReply;
            },
            windowRpc: () => (usesWindowRpc() ? readWindow : undefined),
            recordWatch: (host, id, action) =>
                whileActive(signal, () => ipcRenderer.invoke(fileWatchChannel, host, id, action)),
            send: (packet) => ipcRenderer.invoke("codex_desktop:message-from-view", packet),
            sidebar(command) {
                const invoke = () => ipcRenderer.invoke("codex-enhancer:board-desktop", command);
                return command.kind === "draft"
                    ? afterLocalDraftBinding(command.draftId, signal, invoke)
                    : invoke();
            },
        },
        signal,
    );
    window.addEventListener("beforeunload", desktop.suspendWatches, { capture: true, signal });
    let mountedBoard:
        | { layout: NavigationLayout; owner?: string; checkOverlay?: () => void }
        | undefined;
    let cloudPanel: HTMLElement | undefined;
    let recent: DesktopResults | undefined;
    const activeBoard = () => (cloudPanel?.hidden ? undefined : mountedBoard);
    const board = connectBoard(desktop, activeBoard, signal);
    function publishGeneration(generation?: string) {
        if (generation) cloudPanel?.setAttribute(cloudGeneration, generation);
        else cloudPanel?.removeAttribute(cloudGeneration);
        mountedBoard?.checkOverlay?.();
    }
    const watch = crypto.randomUUID();
    const cloud = createCloudBoard(desktop, {
        watch,
        owner: board.cloudAccount,
        publishGeneration,
        published: () => changes.nativeChanged(),
        pendingWrites: (scope) =>
            ipcRenderer.invoke("codex-enhancer:cloud-pending-writes", scope) as Promise<
                PendingCloudWrite[]
            >,
        protectArchive(pageId, threadId) {
            if (cloudPanel?.getAttribute(cloudPage) !== pageId) return undefined;
            return mountedBoard?.layout.navigation.protectArchive({ cloud: true, threadId });
        },
        archiveResultTargets: (scope) =>
            recent?.cloudArchiveTargets(scope).filter(isThreadId) ?? [],
        observeArchive: (...result) => recent?.observeCloudArchive(...result),
        readConfirmation: (scope, revision) =>
            ipcRenderer.invoke(cloudConfirmationChannel, scope, revision) as Promise<
                CloudConfirmation | undefined
            >,
        load: (account) =>
            ipcRenderer.invoke("codex-enhancer:cloud-board-records", account) as ReturnType<
                CloudBoardPorts["load"]
            >,
        save: (update) => ipcRenderer.invoke("codex-enhancer:cloud-board-records", update),
    });
    const detachCache = () => window.dispatchEvent(new Event(`${watch}:stop`));
    let watchGeneration: string | undefined;
    const stopCloudWatch = board.watchCloudAccount(() => {
        const next = cloud.generation();
        if (watchGeneration && next !== watchGeneration) detachCache();
        watchGeneration = next;
    });
    window.addEventListener(
        `${watch}:blocker`,
        (event) => {
            const owner = board.cloudAccount();
            const id: unknown = (event as CustomEvent<unknown>).detail;
            if (owner && isThreadId(id))
                void desktop
                    .cloud({ action: "observed-blocker", id, watch }, owner)
                    .catch(() => {});
        },
        { signal },
    );
    window.addEventListener(
        cloudArchiveUndone,
        (event) => {
            const detail = (event as CustomEvent<{ id?: unknown; generation?: unknown }>).detail;
            if (isThreadId(detail?.id))
                void cloud.observeArchiveUndo(detail.generation, detail.id).catch(() => {});
        },
        { signal },
    );
    window.addEventListener(watch, () => void cloud.observeInBackground().catch(() => {}), {
        signal,
    });
    window.addEventListener("online", () => void cloud.observeInBackground().catch(() => {}), {
        signal,
    });
    window.addEventListener(
        "offline",
        () => {
            detachCache();
            cloud.clientDisconnected();
        },
        { signal },
    );
    signal.addEventListener(
        "abort",
        () => {
            stopCloudWatch();
            detachCache();
            cloud.invalidate();
        },
        { once: true },
    );
    const changes = createSessionChanges((snapshot) => sends.project(snapshot));
    const stopBoardSnapshots = board.subscribe(() => {
        mountedBoard?.checkOverlay?.();
        if (mountedBoard) changes.nativeChanged();
    });
    signal.addEventListener("abort", stopBoardSnapshots, { once: true });
    const applyCloudWorkspace = (value: unknown) => {
        const input = value as { accountScope?: unknown; enabled?: unknown } | null;
        if (
            typeof input?.accountScope === "string" &&
            typeof input.enabled === "boolean" &&
            board.setCloudWorkspace(input.accountScope, input.enabled)
        )
            changes.nativeChanged();
    };
    listen(signal, "codex-enhancer:cloud-workspace", applyCloudWorkspace);
    listen(signal, cloudConfirmationChannel, (revision) => {
        void cloud.receiveConfirmation(revision).catch(() => {});
    });
    listen(signal, cloudRecordsChangedChannel, cloud.recordsChanged);
    const sends = createNativeSends(
        desktop,
        {
            target: board.nativeSendTarget,
            stopReceipt: board.stopReceipt,
            refresh: board.refresh,
            changed: changes.nativeChanged,
        },
        signal,
    );
    const stop = createWindowStops(
        desktop,
        {
            target: board.nativeSendTarget,
            accountScope: board.accountScope,
            recheck(host, thread) {
                board.notice(host, thread);
                return board.reconcile();
            },
            read: readWindow,
            receipt: board.stopReceipt,
            reconcile: board.reconcile,
        },
        signal,
    );
    let changeAccount: string | undefined;
    const stopChanges = board.watchCloudAccount(() => {
        const scope = board.accountScope();
        if (changeAccount === scope) return;
        changeAccount = scope;
        sends.clear();
        stop.clear();
        changes.dropOtherAccounts(scope);
    });
    signal.addEventListener("abort", stopChanges, { once: true });
    recent = connectResults(board, signal, () => activeBoard()?.owner);
    relay(board, signal);
    observeDesktop(desktop, board, sends, stop, () => cloud.observeInBackground("timer"), signal);
    return {
        ...(window.__officialBridgeInstalled === true &&
            typeof window.__officialBridgeSend === "function" && { modeSelection: {} }),
        fetchState: () => ipcRenderer.invoke("codex-enhancer:ui-items"),
        subscribe(listener, uiSignal) {
            listen(uiSignal, "codex-enhancer:ui-items", listener);
        },
        proof,
        watchConversation: (target, id) =>
            desktop.navigate({ kind: "watch-conversation", target, id }),
        watchCloudTurn(target, surface) {
            const generation = cloud.generation();
            if (!generation) return;
            return observeCloudTurn(
                surface,
                (hint) => {
                    if (cloud.followTurn(generation, target, hint)) changes.nativeChanged();
                },
                (turnId, previouslyRunning) =>
                    void cloud
                        .inspectCompletion(generation, target, turnId, previouslyRunning)
                        .catch(() => {}),
            );
        },
        watchWorkspace: (id, retireOnNavigation) =>
            desktop.navigate({ kind: "watch-workspace", id, retireOnNavigation }),
        openTarget: (target, owner) =>
            desktop.navigate({
                kind: "open",
                ...target,
                besideBoard: true,
                ...(owner && { boardRoute: owner }),
            }),
        mountTasks(surface, expand) {
            const { container } = surface;
            const mainTurn = bindTaskCloudWatch(
                container,
                ({ accountScope, threadId }, hint, inspect) => {
                    const owner = board.cloudAccount();
                    const generation = cloud.generation();
                    if (activeBoard() || !generation || owner?.accountScope !== accountScope)
                        return;
                    const target = { ...owner, threadId };
                    if (inspect)
                        void cloud
                            .inspectCompletion(
                                generation,
                                target,
                                hint.turnId,
                                inspect === "running" ? true : undefined,
                            )
                            .catch(() => {});
                    else if (cloud.followTurn(generation, target, hint)) changes.nativeChanged();
                },
            );
            const unmount = mountTasks(
                {
                    ...surface,
                    setNativeSectionsHidden(visible) {
                        surface.setNativeSectionsHidden(visible);
                        mainTurn.show(visible);
                    },
                },
                createTaskSidebarBoard(board, cloud, recent, container),
                expand,
                (listen) =>
                    mainTurn.watch((current) => {
                        if (current && "hostId" in current) board.opened(current);
                        listen(current);
                    }),
                changes,
            );
            const stopMain = bindMainWatch(container, desktop);
            return () => {
                try {
                    stopMain();
                } finally {
                    unmount();
                }
            };
        },
        mountPage(id, panel, layout, workspace) {
            if (id !== "session-board") return;
            const page: NonNullable<typeof mountedBoard> = workspace
                ? {
                      layout,
                      get owner() {
                          return workspace.id;
                      },
                  }
                : { layout };
            mountedBoard = page;
            cloudPanel = panel;
            const pageId = crypto.randomUUID();
            panel.setAttribute(cloudPage, pageId);
            publishGeneration(cloud.generation());
            const stopCloudSubmissions = observeCloudSubmissions(
                panel,
                ({ generation, id, ...draft }) => {
                    if (cloud.followSubmission(generation, id, draft)) changes.nativeChanged();
                },
            );
            function watchOverlay(connection?: HostConnection) {
                if (connection) desktop.assertCurrent(connection);
                const generation = connection ? undefined : cloud.generation();
                const check = () => {
                    const current = connection
                        ? isCurrentConnection(desktop, connection)
                        : generation && cloud.generation() === generation;
                    if (current) return;
                    layout.closeConversation();
                    panel.firstElementChild?.shadowRoot
                        ?.getElementById("refresh")
                        ?.focus({ preventScroll: true });
                };
                page.checkOverlay = check;
                return () => {
                    if (page.checkOverlay === check) delete page.checkOverlay;
                };
            }
            const feature = bindBoardNavigation(layout, {
                unavailableMessage: () => shell("noSessionArea"),
                async request(path, body, origin) {
                    const owner = workspace?.id;
                    switch (path) {
                        case "/api/cloud-sync": {
                            if (!navigator.onLine || !cloud.generation())
                                throw new Error(shell("connectWorkspace"));
                            await ipcRenderer.invoke("codex-enhancer:cloud-sync", body);
                            await cloud.observeInBackground();
                            return;
                        }
                        case "/api/cloud-workspace":
                            applyCloudWorkspace(
                                await ipcRenderer.invoke("codex-enhancer:cloud-workspace", body),
                            );
                            return;
                        case "/api/cloud-new": {
                            const { mode, projectId } = (body ?? {}) as {
                                mode?: unknown;
                                projectId?: unknown;
                            };
                            const draft = parseCloudDraftTarget(mode, projectId);
                            return feature.showDraft({
                                watch: () => watchOverlay(),
                                navigate: () => cloud.openDraft(draft, pageId, owner),
                            });
                        }
                        case "/api/new":
                            return presentDraft(
                                panel,
                                board,
                                body,
                                owner,
                                layout.close,
                                async (connection) => {
                                    await feature.showDraft({
                                        origin,
                                        watch: () => watchOverlay(connection),
                                    });
                                },
                            );
                        case "/api/archive":
                            if (owner) return board.archiveBesideBoard(body, owner);
                    }
                    return board.request(path, body);
                },
                open(id, attempt) {
                    const connection = cloud.owns(id)
                        ? undefined
                        : desktop.capture(cardThread(id).hostId);
                    attempt.signal.addEventListener("abort", watchOverlay(connection), {
                        once: true,
                    });
                    if (!connection) return cloud.open(id, workspace?.id, attempt);
                    return board.openBesideBoard(id, async (target) => {
                        attempt.signal.throwIfAborted();
                        if ((await layout.navigation.open(target)) !== "opened")
                            throw new Error(shell("leftBoard"));
                    });
                },
                findTrigger: (selector) =>
                    panel.firstElementChild?.shadowRoot?.querySelector<HTMLElement>(selector) ??
                    null,
            });
            try {
                const unmount = mountBoard(
                    panel,
                    withCloudBoard(cloud, board, feature.request, pageId),
                    layout.close,
                    feature.conversation,
                    recent,
                    layout.collapse,
                    changes,
                    {
                        titleTarget: board.titleTarget,
                        accountScope: board.accountScope,
                        workVisit: cloud.generation,
                    },
                );
                return () => {
                    mountedBoard = undefined;
                    publishGeneration();
                    panel.removeAttribute(cloudPage);
                    cloudPanel = undefined;
                    stopCloudSubmissions();
                    unmount();
                };
            } catch (error) {
                mountedBoard = undefined;
                publishGeneration();
                panel.removeAttribute(cloudPage);
                cloudPanel = undefined;
                stopCloudSubmissions();
                throw error;
            }
        },
    };
}

export interface DesktopRuntime {
    sidebarMounted(): boolean;
    mountUi(): void;
    unmountUi(): void;
    stop(): void;
}

export function start(
    mountBoard: MountBoard,
    mountTasks: MountTasks,
    connectResults: ConnectResults,
    present: (signal: AbortSignal) => void,
): void {
    proof("preload-entered", { protocol: location.protocol, top: window.top === window });
    if (!isNativeDesktopWindow()) return;
    const lifetime = new AbortController();
    const { signal } = lifetime;
    let services: UiHostOptions | undefined;
    let ui: UiHost | undefined;
    const host: DesktopRuntime = {
        sidebarMounted: () => !signal.aborted && ui?.sidebarMounted() === true,
        mountUi() {
            if (!services || signal.aborted || ui) return;
            const mounted = startUiHost(services, signal);
            if (signal.aborted) mounted.stop();
            else ui = mounted;
        },
        unmountUi() {
            const mounted = ui;
            if (services && mounted && !mounted.canSwitchMode()) return;
            ui = undefined;
            mounted?.stop();
        },
        stop() {
            services = undefined;
            try {
                host.unmountUi();
            } finally {
                lifetime.abort();
                if (window.__codexEnhancerHost === host) delete window.__codexEnhancerHost;
            }
        },
    };
    try {
        window.__codexEnhancerHost?.stop();
        window.__codexEnhancerHost = host;
        window.addEventListener("pagehide", host.stop, { once: true, signal });
        present(signal);
        services = startSessionServices(mountBoard, mountTasks, connectResults, signal);
        host.mountUi();
        void installAutomaticTitles(signal).catch(() => undefined);
    } catch (error) {
        host.stop();
        proof("preload-failed", {
            error: error instanceof Error ? (error.stack ?? error.message) : String(error),
        });
    }
}

declare global {
    interface Window {
        __codexEnhancerHost?: DesktopRuntime;
    }
}
