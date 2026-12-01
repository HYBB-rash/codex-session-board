import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { IpcMain, WebContents } from "electron";
import { HostUnavailableError, startBoardServer } from "../../compat/server.js";
import { stateDir } from "../../installer/paths.js";
import { boardUpdateStatus } from "../../installer/release/store.js";
import { boardFrame, handleBoard } from "../ipc/guard.js";
import { pendingRequests } from "../requests.js";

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

export function createBoardBroker() {
    let activeSender: WebContents | undefined;
    let activeAccount: string | undefined;
    const pending = pendingRequests<string, unknown, WebContents>(
        (error) => new Error(String(error)),
    );

    function attach(sender: WebContents, account: unknown): void {
        if (activeSender !== sender) {
            if (activeSender && !activeSender.isDestroyed()) return;
            activeSender = sender;
            sender.on("destroyed", () => {
                if (activeSender !== sender) return;
                activeSender = undefined;
                activeAccount = undefined;
                pending.cancel("Codex 窗口已关闭", (owner) => owner === sender);
            });
        }
        activeAccount = typeof account === "string" ? account : undefined;
    }

    function settle(result: RelayResult): void {
        const job = pending.take(result.id);
        if (!job) return;
        if (result.error !== undefined) job.reject(new Error(result.error));
        else job.resolve(result.value);
    }

    async function dispatch(path: string, body?: object): Promise<unknown> {
        if (path === "/api/plugin-update") return boardUpdateStatus(body !== undefined);
        const sender = activeSender;
        const account = activeAccount;
        if (!sender || sender.isDestroyed() || !account) throw new HostUnavailableError();
        const id = randomUUID();
        const request: BoardRelayRequest = {
            id,
            path,
            account,
            ...(body === undefined ? {} : { body }),
        };
        return pending.request(id, sender, 30000, "Codex 看板请求超时", () =>
            sender.send("codex-enhancer:board-relay", request),
        );
    }

    function register(ipcMain: IpcMain): void {
        ipcMain.on("codex-enhancer:board-authority", (event, account) => {
            if (boardFrame(event)) attach(event.sender, account);
        });
        ipcMain.on("codex-enhancer:board-result", (event, value) => {
            if (!boardFrame(event) || typeof value !== "object" || value === null) return;
            const result = value as Partial<RelayResult>;
            if (typeof result.id === "string" && pending.owner(result.id) === event.sender) {
                settle(result as RelayResult);
            }
        });
        handleBoard(ipcMain, "board-update", (_event, start) => boardUpdateStatus(start === true));
    }

    async function listen(
        log: (event: string, detail?: Record<string, unknown>) => void,
    ): Promise<void> {
        const service = await startBoardServer({
            request: dispatch,
            stateDir: join(stateDir, "session-board"),
            cacheAccount: () => activeAccount,
            cacheError: (error) => log("board-cache-error", { error: String(error) }),
        });
        log("board-listening", { url: service.url });
    }
    return { register, listen };
}
