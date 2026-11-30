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
import type { ProjectJournal } from "../extensions/project-management-types.js";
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

function notifyBoard(board: BoardService, host: HostId, packet: NativeNotification) {
    const { method, params } = packet;
    if (method === "project/changed") board.projectChanged(host);
    if (
        method === "fs/changed" &&
        typeof params?.watchId === "string" &&
        Array.isArray(params.changedPaths) &&
        board.taskChanged(host, params.watchId, params.changedPaths)
    ) {
        void board
            .refresh()
            .catch((error: unknown) => proof("board-observation-failed", { error: String(error) }));
    }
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
        if (document.querySelector("[data-app-shell-workspace]")) {
            void board
                .refresh()
                .catch((error: unknown) =>
                    proof("board-observation-failed", { error: String(error) }),
                );
        }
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

function connectBoard(desktop: DesktopConnection, closePage: () => void): BoardService {
    return createBoardService(desktop, {
        async load(account) {
            return (await ipcRenderer.invoke(
                "codex-enhancer:board-records",
                account,
            )) as LoadedBoardRecords;
        },
        async loadTaskCache(account) {
            return (await ipcRenderer.invoke("codex-enhancer:task-cache", account)) as Card[];
        },
        async saveTaskCache(account, cards) {
            await ipcRenderer.invoke("codex-enhancer:task-cache", account, cards);
        },
        async loadTodoCache(account) {
            return (await ipcRenderer.invoke("codex-enhancer:todo-cache", account)) as CachedTodo[];
        },
        async saveTodoCache(account, cards) {
            await ipcRenderer.invoke("codex-enhancer:todo-cache", account, cards);
        },
        async save(update) {
            await ipcRenderer.invoke("codex-enhancer:board-records", update);
        },
        async preparePhase(update) {
            return (await ipcRenderer.invoke("codex-enhancer:board-phase-intent", update)) === true;
        },
        async settleTitle(resolution) {
            return (
                (await ipcRenderer.invoke("codex-enhancer:board-title-result", resolution)) === true
            );
        },
        async loadLedger(account) {
            return (await ipcRenderer.invoke(
                "codex-enhancer:board-ledger",
                account,
            )) as BoardLedger;
        },
        async writeLedger(account, ledger) {
            await ipcRenderer.invoke("codex-enhancer:board-ledger", account, ledger);
        },
        async projectJournal(account, value?: ProjectJournal) {
            return ipcRenderer.invoke("codex-enhancer:board-project-journal", account, value);
        },
        async settings(account) {
            return readSettings(await ipcRenderer.invoke("codex-enhancer:board-config", account));
        },
        async titleEpoch(account) {
            return (await ipcRenderer.invoke(
                "codex-enhancer:board-title-epoch",
                account,
            )) as number;
        },
        closePage,
        authority(account) {
            ipcRenderer.send("codex-enhancer:board-authority", account);
        },
        updateStatus(start) {
            return ipcRenderer.invoke("codex-enhancer:board-update", start);
        },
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
                    open: (id, origin) => openConversation(() => board.openBesideBoard(id), origin),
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
