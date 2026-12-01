/// <reference lib="dom" />

import { ipcRenderer } from "electron";
import type { BoardLedger } from "../extensions/archive.js";
import {
    createDesktopConnection,
    type DesktopConnection,
    type HostId,
    hostId,
    isThreadId,
} from "../extensions/desktop/connection.js";
import type { LoadedBoardRecords } from "../extensions/records.js";
import { type BoardService, type Card, createBoardService } from "../extensions/service.js";
import { readSettings } from "../extensions/settings.js";
import type { CachedTodo } from "../extensions/todo/service.js";
import type { BoardConversation, BoardRequest } from "../ui/controller";
import type { BoardRelayRequest } from "./board/broker.js";
import { bindTodoComposer } from "./board/todo-composer.js";
import { startUiHost } from "./host.js";

function proof(stage: string, extra: Record<string, unknown> = {}): void {
    ipcRenderer.send("codex-enhancer:proof", { stage, href: location.href, ...extra });
}

export type MountBoard = (
    panel: HTMLElement,
    request: BoardRequest,
    close: () => void,
    conversation: BoardConversation,
) => () => void;

export type MountTasks = (container: HTMLElement, board: BoardService) => () => void;

const sideChatNotification = /^(turn\/(started|completed)|thread\/status\/changed)$/;
const boardNotification = /^(thread\/(archived|unarchived)|item\/completed)$/;
type NativeNotification = NonNullable<ReturnType<DesktopConnection["receive"]>>;

function refreshObservedBoard(board: BoardService) {
    void board
        .refresh()
        .catch((error: unknown) => proof("board-observation-failed", { error: String(error) }));
}

function notifyBoard(board: BoardService, host: HostId, packet: NativeNotification) {
    const { method, params } = packet;
    if (method === "project/changed") board.projectChanged(host);
    if (
        method === "fs/changed" &&
        typeof params?.watchId === "string" &&
        Array.isArray(params.changedPaths) &&
        board.taskChanged(host, params.watchId, params.changedPaths)
    )
        refreshObservedBoard(board);
    if (!isThreadId(params?.threadId) || typeof method !== "string") return;
    const sideChat = sideChatNotification.test(method);
    if (sideChat || boardNotification.test(method)) board.notice(host, params.threadId, sideChat);
}

function observeDesktop(desktop: DesktopConnection, board: BoardService): void {
    const receive = (data: unknown) => {
        const packet = desktop.receive(data);
        const host = packet?.hostId && hostId(packet.hostId);
        if (!host || !packet) return;
        if (packet.type === "codex-app-server-connection-changed")
            board.sideChatConnectionChanged(host, packet.state === "connected");
        if (packet.type === "mcp-notification") notifyBoard(board, host, packet);
    };
    window.addEventListener("message", ({ data, origin, source }) => {
        if (source === window && origin === location.origin) receive(data);
    });
    const nativeChannel = "codex_desktop:message-for-view";
    const receiveNative = (_event: unknown, data: unknown) => receive(data);
    ipcRenderer.on(nativeChannel, receiveNative);
    const timer = window.setInterval(() => {
        if (document.querySelector("[data-app-shell-workspace]")) refreshObservedBoard(board);
    }, 4000);
    window.addEventListener(
        "pagehide",
        () => {
            window.clearInterval(timer);
            ipcRenderer.removeListener(nativeChannel, receiveNative);
        },
        { once: true },
    );
}

function boardCall<Value = unknown>(operation: string, ...args: unknown[]): Promise<Value> {
    return ipcRenderer.invoke(`codex-enhancer:${operation}`, ...args) as Promise<Value>;
}

async function boardWrite(operation: string, ...args: unknown[]): Promise<void> {
    await boardCall(operation, ...args);
}

function connectBoard(desktop: DesktopConnection, closePage: () => void): BoardService {
    return createBoardService(desktop, {
        load: (account) => boardCall<LoadedBoardRecords>("board-records", account),
        loadTaskCache: (account) => boardCall<Card[]>("task-cache", account),
        saveTaskCache: (account, cards) => boardWrite("task-cache", account, cards),
        loadTodoCache: (account) => boardCall<CachedTodo[]>("todo-cache", account),
        saveTodoCache: (account, cards) => boardWrite("todo-cache", account, cards),
        save: (update) => boardWrite("board-records", update),
        preparePhase: async (update) => (await boardCall("board-phase-intent", update)) === true,
        settleTitle: async (resolution) =>
            (await boardCall("board-title-result", resolution)) === true,
        loadLedger: (account) => boardCall<BoardLedger>("board-ledger", account),
        writeLedger: (account, ledger) => boardWrite("board-ledger", account, ledger),
        projectJournal: (account, value) => boardCall("board-project-journal", account, value),
        settings: async (account) => readSettings(await boardCall("board-config", account)),
        titleEpoch: (account) => boardCall<number>("board-title-epoch", account),
        closePage,
        authority(account) {
            ipcRenderer.send("codex-enhancer:board-authority", account);
        },
        updateStatus: (start) => boardCall("board-update", start),
        proof,
    });
}

function relay(board: BoardService): void {
    ipcRenderer.on("codex-enhancer:board-relay", (_event, value) => {
        const { id, path, body, account } = value as BoardRelayRequest;
        void board.request(path, body, account).then(
            (result) => ipcRenderer.send("codex-enhancer:board-result", { id, value: result }),
            (error: unknown) =>
                ipcRenderer.send("codex-enhancer:board-result", {
                    id,
                    error: error instanceof Error ? error.message : String(error),
                }),
        );
    });
}

function cardTrigger(panel: HTMLElement, id: string): HTMLElement | null {
    const root = panel.firstElementChild?.shadowRoot;
    return (
        root?.querySelector<HTMLElement>(
            `.card[data-id="${CSS.escape(id)}"] [data-action="open-conversation"]`,
        ) ?? null
    );
}

function desktopBoard(mountBoard: MountBoard, mountTasks?: MountTasks) {
    const desktop = createDesktopConnection({
        bootstrap: () => ipcRenderer.sendSync("codex_desktop:get-initial-sidebar-bootstrap"),
        send: (packet) => ipcRenderer.invoke("codex_desktop:message-from-view", packet),
        sidebar: (command) => ipcRenderer.invoke("codex-enhancer:board-desktop", command),
    });
    let closePage: (() => void) | undefined;
    const board = connectBoard(desktop, () => closePage?.());
    relay(board);
    observeDesktop(desktop, board);
    return startUiHost({
        fetchState: () => ipcRenderer.invoke("codex-enhancer:ui-items"),
        subscribe(listener) {
            ipcRenderer.on("codex-enhancer:ui-items", (_event, payload) => listener(payload));
        },
        proof,
        watchConversation: (target, id) =>
            desktop.navigate({ kind: "watch-conversation", target, id }),
        ...(mountTasks
            ? { mountTasks: (container: HTMLElement) => mountTasks(container, board) }
            : {}),
        mountPage(id, panel, close, closeConversation, openConversation) {
            if (id !== "session-board") return;
            closePage = close;
            const todo = bindTodoComposer(
                desktop,
                board,
                closeConversation,
                openConversation,
                proof,
            );
            const unmount = mountBoard(
                panel,
                (path, body, origin) => {
                    if (path === "/api/new") {
                        const root = panel.firstElementChild?.shadowRoot;
                        const trigger = origin ?? root?.getElementById("new-session") ?? undefined;
                        return board.createBesideBoard(body, async () => {
                            await openConversation(async () => {}, trigger, { draft: true });
                        });
                    }
                    if (path === "/api/todo/open") return todo.open(body, origin);
                    return board.request(path, body);
                },
                close,
                {
                    open: (id, origin) =>
                        openConversation(
                            {
                                openCard: () => board.openBesideBoard(id),
                                findCardTrigger: () => cardTrigger(panel, id),
                            },
                            origin,
                        ),
                    close: closeConversation,
                },
            );
            return () => {
                closePage = undefined;
                todo.stop();
                unmount();
            };
        },
    });
}

export function start(mountBoard: MountBoard, mountTasks?: MountTasks): void {
    proof("preload-entered", { protocol: location.protocol, top: window.top === window });
    if (
        location.origin !== "app://-" ||
        location.pathname !== "/index.html" ||
        window.top !== window
    )
        return;
    try {
        window.__codexEnhancerHost?.stop();
        window.__codexEnhancerHost = desktopBoard(mountBoard, mountTasks);
    } catch (error) {
        proof("preload-failed", {
            error: error instanceof Error ? (error.stack ?? error.message) : String(error),
        });
    }
}

declare global {
    interface Window {
        __codexEnhancerHost?: ReturnType<typeof desktopBoard>;
    }
}
