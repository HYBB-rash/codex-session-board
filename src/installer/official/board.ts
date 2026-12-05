import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { errorText } from "../../error-text.js";
import type { DesktopCommand } from "../../extensions/desktop/world.js";
import { desktopWorldSource } from "../../extensions/desktop/world-source.js";
import { boardSidebarItem } from "../../extensions/sidebar-item.js";
import { boardStorageChannels } from "../../runtime/board/storage.js";
import { logs, outputDir, stateDir } from "../paths.js";
import { boardUpdateStatus } from "../release/store.js";
import { processLog } from "../system-files.js";
import { attachOfficial, type CdpConnection, evaluate, withOfficialAttachment } from "./attach.js";
import { isRunning, officialReceipt, pollOfficial, readLaunch, stopProcess } from "./launch.js";
import { installOfficialTodo, prepareOfficialTodo } from "./todo.js";
import { windowsProcessCreated } from "./windows.js";

export interface BoardService {
    pid: number;
    appPid: number;
    port: number;
    startedAt: string;
    created?: string;
}

export interface BridgeRequest {
    id: number;
    method: "send" | "invoke";
    channel: string;
    args: unknown[];
}

type OfficialStorage = ReturnType<typeof boardStorageChannels>;

const item = boardSidebarItem();

const logPath = path.join(logs, "official-board.log");
export const logBoard = processLog(logPath);

const {
    read: readBoard,
    write: writeBoard,
    clear: clearBoard,
} = officialReceipt<BoardService>(
    "board.json",
    ({ appPid, port }) => typeof appPid === "number" && typeof port === "number",
);

function boardRunning(service: BoardService): boolean {
    if (!isRunning(service.pid)) return false;
    if (process.platform !== "win32") return true;
    return (
        typeof service.created === "string" &&
        windowsProcessCreated(service.pid) === service.created
    );
}

function ownsBridge(binding: string): string {
    return `window.__officialBridgeSend && window.__officialBridgeSend === window[${JSON.stringify(binding)}]`;
}

function bridgeReply(
    connection: CdpConnection,
    binding: string,
    id: number,
    ok: boolean,
    value: unknown,
): void {
    const payload = JSON.stringify(value ?? null);
    void evaluate(
        connection,
        `${ownsBridge(binding)} && window.__officialBridgeReply?.(${JSON.stringify(id)}, ${ok}, ${payload})`,
        5000,
    ).catch((error: unknown) => logBoard("bridge-reply-failed", { error: String(error) }));
}

async function invoke(
    connection: CdpConnection,
    storage: OfficialStorage,
    channel: string,
    args: unknown[],
): Promise<unknown> {
    const run = storage.get(channel);
    if (run) return run(args[0], args[1]);
    switch (channel) {
        case "codex-enhancer:ui-items":
            return { items: [item], autoOpen: false };
        case "codex-enhancer:board-update":
            return boardUpdateStatus(args[0] === true);
        case "codex-enhancer:board-desktop":
            return evaluate(connection, desktopWorldSource(args[0] as DesktopCommand), 30000);
        case "codex_desktop:message-from-view":
            return evaluate(
                connection,
                `window.electronBridge.sendMessageFromView(${JSON.stringify(args[0])})`,
                30000,
            );
        default:
            throw new Error(`未知的看板通道：${channel}`);
    }
}

function receive(
    connection: CdpConnection,
    storage: OfficialStorage,
    binding: string,
    value: unknown,
): void {
    if (typeof value !== "object" || value === null) return;
    const params = value as { name?: unknown; payload?: unknown };
    if (params.name !== binding || typeof params.payload !== "string") return;
    let request: BridgeRequest;
    try {
        request = JSON.parse(params.payload) as BridgeRequest;
    } catch {
        return;
    }
    if (process.env.CODEX_ENHANCER_DEBUG_BRIDGE === "1")
        logBoard("bridge-call", {
            method: request.method,
            channel: request.channel,
            id: request.id,
        });
    if (request.method === "send") {
        if (request.channel === "codex-enhancer:proof")
            logBoard("proof", { value: request.args[0] });
        bridgeReply(connection, binding, request.id, true, null);
        return;
    }
    void invoke(connection, storage, request.channel, request.args).then(
        (result) => bridgeReply(connection, binding, request.id, true, result),
        (error: unknown) => bridgeReply(connection, binding, request.id, false, errorText(error)),
    );
}

async function inject(
    connection: CdpConnection,
    storage: OfficialStorage,
    binding: string,
): Promise<void> {
    await connection.call("Runtime.enable");
    await connection.call("Page.enable");
    const added = await connection.call("Runtime.addBinding", { name: binding });
    if (added.error) throw new Error(added.error.message ?? "无法建立看板桥接");
    connection.onEvent((method, params) => {
        if (method === "Runtime.bindingCalled") receive(connection, storage, binding, params);
    });
    const shim = readFileSync(path.join(outputDir, "official", "inject.js"), "utf8");
    await evaluate(
        connection,
        `window.__officialBridgeSend = window[${JSON.stringify(binding)}];\n${shim}`,
        10000,
    );
    const installed = await evaluate<boolean>(
        connection,
        "window.__officialBridgeInstalled === true",
    );
    if (!installed) throw new Error("官方窗口没有接受看板桥接");
    await evaluate(
        connection,
        `(async () => {
            const bootstrap = await window.electronBridge.getInitialSidebarBootstrap();
            if (!(${ownsBridge(binding)})) throw new Error("看板桥接已更换");
            window.__officialBootstrap = bootstrap;
            return true;
        })()`,
        20000,
    );
    const preload = readFileSync(path.join(outputDir, "runtime", "preload.js"), "utf8");
    await evaluate(
        connection,
        `(() => {
            if (!(${ownsBridge(binding)})) throw new Error("看板桥接已更换");
            const module = { exports: {} };
            (function (require, module, exports) {\n${preload}\n})(window.__officialRequire, module, module.exports);
            window.__officialBridgeHost = window.__codexEnhancerHost;
            return true;
        })()`,
        30000,
    );
    const mounted = `Boolean(${ownsBridge(binding)} && document.querySelector('[data-codex-enhancer-item="session-board"]'))`;
    const ready = await pollOfficial(
        10000,
        async () => (await evaluate<boolean>(connection, mounted, 5000)) || undefined,
    );
    if (!ready) throw new Error("会话看板入口没有出现在原生侧栏");
}

function waitForDisconnect(
    connection: CdpConnection,
    appPid: number,
    signal: AbortSignal,
): Promise<void> {
    if (signal.aborted) return Promise.resolve();
    return new Promise((resolve) => {
        const finish = (): void => {
            clearInterval(timer);
            offEvent();
            signal.removeEventListener("abort", finish);
            resolve();
        };
        const offEvent = connection.onEvent((method) => {
            const pageEnded =
                method === "Inspector.targetCrashed" || method === "Page.loadEventFired";
            if (method === null || pageEnded) finish();
        });
        const timer = setInterval(() => {
            if (!isRunning(appPid)) finish();
        }, 2000);
        signal.addEventListener("abort", finish, { once: true });
    });
}

async function attachOnce(
    appPid: number,
    storage: OfficialStorage,
    signal: AbortSignal,
    todo: ReturnType<typeof prepareOfficialTodo>,
) {
    const created = process.platform === "win32" ? windowsProcessCreated(process.pid) : null;
    if (process.platform === "win32" && !created) throw new Error("无法确认看板服务进程");
    const attached = await attachOfficial(appPid);
    const binding = `__officialBridgeSend_${randomUUID().replaceAll("-", "")}`;
    try {
        if (todo)
            await installOfficialTodo(attached.connection, todo).catch((error: unknown) => {
                logBoard("todo-install-failed", { error: errorText(error) });
            });
        await inject(attached.connection, storage, binding);
        writeBoard({
            pid: process.pid,
            appPid,
            port: attached.port,
            startedAt: new Date().toISOString(),
            ...(created ? { created } : {}),
        });
        logBoard("board-injected", { pid: process.pid, appPid, port: attached.port });
        await waitForDisconnect(attached.connection, appPid, signal);
    } finally {
        await evaluate(
            attached.connection,
            `${ownsBridge(binding)} && window.__officialBridgeStop?.()`,
            1000,
        ).catch(() => undefined);
        attached.connection.close();
        if (readBoard()?.pid === process.pid) clearBoard();
    }
}

async function runOfficialBoard(): Promise<void> {
    const launch = readLaunch();
    if (!launch) throw new Error("请先通过看板启动器启动官方 Codex");
    const storage = boardStorageChannels(path.join(stateDir, "session-board"), "official");
    const todo = process.platform === "darwin" ? prepareOfficialTodo(launch.appDir) : undefined;
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    let failures = 0;
    try {
        while (!controller.signal.aborted && isRunning(launch.pid)) {
            try {
                await attachOnce(launch.pid, storage, controller.signal, todo);
                failures = 0;
            } catch (error) {
                failures++;
                logBoard("board-attach-failed", { error: errorText(error), failures });
                if (failures >= 5) throw error;
                await delay(2000);
            }
            if (!controller.signal.aborted && isRunning(launch.pid)) await delay(1000);
        }
    } finally {
        process.removeListener("SIGINT", stop);
        process.removeListener("SIGTERM", stop);
    }
    logBoard("board-stopped", { pid: process.pid });
}

export async function serveOfficialBoard(): Promise<void> {
    try {
        await runOfficialBoard();
    } catch (error) {
        logBoard("serve-failed", {
            error: errorText(error),
            stack: error instanceof Error ? (error.stack ?? null) : null,
        });
        throw error;
    }
}

export async function startOfficialBoard(appPid: number): Promise<BoardService> {
    const active = readBoard();
    if (active && active.appPid === appPid && boardRunning(active)) return active;
    mkdirSync(logs, { recursive: true, mode: 0o700 });
    const child = spawn(
        process.execPath,
        [path.join(outputDir, "bin", "codex-enhancer.js"), "official", "serve"],
        {
            cwd: path.dirname(outputDir),
            env: process.env,
            detached: true,
            windowsHide: true,
            stdio: "ignore",
        },
    );
    child.unref();
    const service = await pollOfficial(30000, () => {
        const current = readBoard();
        return current?.appPid === appPid && boardRunning(current) ? current : undefined;
    });
    if (!service) throw new Error(`看板服务没有启动，请查看 ${logPath}`);
    return service;
}

export async function boardStatus() {
    const service = readBoard();
    const running = service !== null && boardRunning(service);
    if (!running) return { service, running, injected: false };
    const injected = await withOfficialAttachment(service.appPid, ({ connection }) =>
        evaluate<boolean>(connection, "Boolean(window.__codexEnhancerHost)", 4000),
    ).catch(() => false);
    return { service, running, injected };
}

export async function stopOfficialBoard(): Promise<boolean> {
    const service = readBoard();
    if (!service) return false;
    await stopProcess(service.pid, () => boardRunning(service));
    clearBoard();
    return true;
}
