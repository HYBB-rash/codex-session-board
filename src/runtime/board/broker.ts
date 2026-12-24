import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { IpcMain, IpcMainEvent, WebContents } from "electron";
import { hostUnavailableError } from "../../compat/board-availability.js";
import { startBoardServer } from "../../compat/server.js";
import { runtimeIssue } from "../../i18n/wire/runtime.js";
import { storageIssue } from "../../i18n/wire/storage.js";
import { stateDir } from "../../installer/paths.js";
import { boardUpdateStatus } from "../../installer/release/store.js";
import { boardDocument, boardFrame, handleBoard } from "../ipc/guard.js";
import { pendingRequests } from "../requests.js";
import { createWindowWatches, fileWatchChannel } from "./file-watches.js";

export interface BoardRelayRequest {
    id: string;
    path: string;
    account: string;
    body?: object;
}

interface RelayResult {
    id: string;
    value?: unknown;
    error?: string;
}

export function createBoardRelay<Owner>(
    directory: string,
    send: (owner: Owner, request: BoardRelayRequest) => void | Promise<void>,
) {
    let activeOwner: Owner | undefined;
    let activeAccount: string | undefined;
    const pending = pendingRequests<string, unknown, Owner>();

    function release(owner: Owner): void {
        if (activeOwner !== owner) return;
        activeOwner = undefined;
        activeAccount = undefined;
        pending.cancel(runtimeIssue.closed);
    }

    function publish(owner: Owner, account: unknown): void {
        if (activeOwner !== undefined && activeOwner !== owner) return;
        const next = typeof account === "string" ? account : undefined;
        if (activeAccount !== next) pending.cancel(runtimeIssue.account);
        activeOwner = owner;
        activeAccount = next;
    }

    function reply(owner: Owner, value: unknown): void {
        if (typeof value !== "object" || value === null) return;
        const result = value as Partial<RelayResult>;
        if (typeof result.id !== "string") return;
        const job = pending.take(result.id, (sender) => sender === owner);
        if (!job) return;
        if (result.error !== undefined) job.reject(new Error(result.error));
        else job.resolve(result.value);
    }

    async function dispatch(path: string, body?: object): Promise<unknown> {
        if (path === "/api/plugin-update") return boardUpdateStatus(body !== undefined);
        const owner = activeOwner;
        const account = activeAccount;
        if (owner === undefined || !account) throw hostUnavailableError();
        const id = randomUUID();
        const request: BoardRelayRequest = {
            id,
            path,
            account,
            ...(body === undefined ? {} : { body }),
        };
        return pending.request(id, owner, 30000, runtimeIssue.timeout, () => {
            void Promise.resolve(send(owner, request)).catch((error: unknown) =>
                pending.reject(id, error),
            );
        });
    }

    async function listen(log: (event: string, detail?: Record<string, unknown>) => void) {
        const service = await startBoardServer({
            request: dispatch,
            stateDir: directory,
            activeAccount: () => activeAccount,
            stopError: (error) => log("board-stop-error", { error: String(error) }),
        });
        log("board-listening", { url: service.url });
        return service;
    }
    return { listen, publish, release, reply };
}

function currentFrame(event: IpcMainEvent) {
    return (
        boardFrame(event) &&
        !event.sender.isDestroyed() &&
        event.senderFrame === event.sender.mainFrame
    );
}

export function createBoardBroker() {
    const relay = createBoardRelay<WebContents>(
        join(stateDir, "session-board"),
        (sender, request) => sender.send("codex-enhancer:board-relay", request),
    );
    const observed = new WeakSet<AbortSignal>();

    function register(ipcMain: IpcMain): void {
        const watches = new WeakMap<WebContents, ReturnType<typeof createWindowWatches>>();
        handleBoard(ipcMain, fileWatchChannel, ({ sender, senderFrame }, host, id, action) => {
            if (sender.isDestroyed() || senderFrame !== sender.mainFrame)
                throw new Error(storageIssue.ipc);
            const update = watches.get(sender) ?? createWindowWatches();
            watches.set(sender, update);
            return update(host, id, action);
        });
        ipcMain.on("codex-enhancer:board-authority", (event, account) => {
            if (!currentFrame(event)) return;
            const sender = event.sender;
            const document = boardDocument(sender);
            if (!observed.has(document)) {
                observed.add(document);
                document.addEventListener("abort", () => relay.release(sender), { once: true });
            }
            relay.publish(sender, account);
        });
        ipcMain.on("codex-enhancer:board-result", (event, value) => {
            if (currentFrame(event)) relay.reply(event.sender, value);
        });
        handleBoard(ipcMain, "codex-enhancer:board-update", (_event, start) =>
            boardUpdateStatus(start === true),
        );
    }
    return { register, listen: relay.listen };
}
