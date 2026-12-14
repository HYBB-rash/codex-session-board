import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { errorText } from "../../error-text.js";
import { boardSidebarItem } from "../../extensions/sidebar-item.js";
import { createBoardAuthority } from "../../runtime/board/authority/ports/host.js";
import { createBoardRelay } from "../../runtime/board/broker.js";
import {
    cloudConfirmationChannel,
    cloudRecordsChangedChannel,
} from "../../runtime/board/cloud-confirmation.js";
import { createWindowWatches, fileWatchChannel } from "../../runtime/board/file-watches.js";
import { logs, outputDir, stateDir } from "../paths.js";
import { sessionProtocol } from "../release/manifest.js";
import { boardUpdateStatus } from "../release/store.js";
import { processLog } from "../system-files.js";
import {
    attachOfficial,
    type CdpConnection,
    evaluate,
    sidebarContext,
    withOfficialAttachment,
} from "./attach.js";
import {
    findCodexPages,
    isRunning,
    type OfficialLaunch,
    officialPort,
    officialReceipt,
    pollOfficial,
    probeOfficial,
    readLaunch,
    readPort,
    stopProcess,
} from "./launch.js";
import { linuxProcess, ownsLinuxLaunch } from "./linux-process.js";
import { windowsProcessCreated } from "./windows.js";

export interface BoardService {
    sessionProtocol?: number;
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

export function officialBoardChannels(
    directory: string,
    events?: { confirmation(revision: number): void; recordsChanged(): void },
) {
    return {
        ...createBoardAuthority(directory, "official", events),
        pages: new Set<OfficialPage>(),
    };
}

type OfficialChannels = ReturnType<typeof officialBoardChannels>;

type WindowWatches = ReturnType<typeof createWindowWatches>;
type OfficialPage = { connection: CdpConnection; binding: string; watches?: WindowWatches };
type OfficialRelay = ReturnType<typeof createBoardRelay<OfficialPage>>;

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
    if (process.platform === "linux")
        return Boolean(service.created && linuxProcess(service.pid)?.created === service.created);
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

function deliverBoardEvent({ connection, binding }: OfficialPage, channel: string, value: unknown) {
    return evaluate<boolean>(
        connection,
        `Boolean(${ownsBridge(binding)} && window.__officialBridgeReceive?.(${JSON.stringify(channel)}, ${JSON.stringify(value)}))`,
        5000,
    );
}

export async function invokeOfficialBoard(
    page: OfficialPage,
    { storage, cloud }: OfficialChannels,
    channel: string,
    args: unknown[],
): Promise<unknown> {
    const { connection, binding } = page;
    const run = storage.get(channel);
    const execute = (script: string) =>
        evaluate(
            connection,
            `(async () => {
                if (!(${ownsBridge(binding)})) throw new Error("Codex 看板已重新连接，请重试");
                const value = await (${script});
                if (!(${ownsBridge(binding)})) throw new Error("Codex 看板已重新连接，请重试");
                return value;
            })()`,
            30000,
        );
    if (run) return run(execute, args[0], args[1], page);
    switch (channel) {
        case fileWatchChannel:
            return page.watches?.(args[0], args[1], args[2]);
        case "codex-enhancer:ui-items":
            return { items: [item], autoOpen: false };
        case "codex-enhancer:board-update":
            return boardUpdateStatus(args[0] === true);
        case "codex-enhancer:board-desktop":
            return cloud.desktop(args[0], execute, page);
        case "codex-enhancer:cloud-sync":
            return cloud.synchronize(args[0], execute, page);
        case "codex-enhancer:cloud-workspace":
            return cloud.setWorkspace(args[0], execute);
        case "codex-enhancer:cloud-pending-writes":
            return cloud.pending(args[0], execute);
        case cloudConfirmationChannel:
            return cloud.confirmation(args[0], args[1], execute);
        default:
            throw new Error(`未知的看板通道：${channel}`);
    }
}

function receive(
    page: OfficialPage,
    channels: OfficialChannels,
    relay: OfficialRelay | undefined,
    value: unknown,
): void {
    const { connection, binding } = page;
    if (typeof value !== "object" || value === null) return;
    const params = value as { name?: unknown; payload?: unknown };
    if (
        params.name !== binding ||
        typeof params.payload !== "string" ||
        params.payload.length > 8 * 1024 * 1024
    )
        return;
    let request: BridgeRequest;
    try {
        request = JSON.parse(params.payload) as BridgeRequest;
    } catch {
        return;
    }
    if (
        !request ||
        !Number.isSafeInteger(request.id) ||
        request.id < 1 ||
        typeof request.channel !== "string" ||
        !Array.isArray(request.args)
    )
        return;
    if (process.env.CODEX_ENHANCER_DEBUG_BRIDGE === "1")
        logBoard("bridge-call", {
            method: request.method,
            channel: request.channel,
            id: request.id,
        });
    if (request.method === "send") {
        switch (request.channel) {
            case "codex-enhancer:proof":
                logBoard("proof", { value: request.args[0] });
                break;
            case "codex-enhancer:board-authority":
                relay?.publish(page, request.args[0]);
                break;
            case "codex-enhancer:board-result":
                relay?.reply(page, request.args[0]);
                break;
        }
        bridgeReply(connection, binding, request.id, true, null);
        return;
    }
    if (request.method !== "invoke") return;
    void invokeOfficialBoard(page, channels, request.channel, request.args).then(
        (result) => bridgeReply(connection, binding, request.id, true, result),
        (error: unknown) => bridgeReply(connection, binding, request.id, false, errorText(error)),
    );
}

async function inject(
    page: OfficialPage,
    channels: OfficialChannels,
    relay: OfficialRelay | undefined,
): Promise<void> {
    const { connection, binding } = page;
    const added = await connection.call("Runtime.addBinding", { name: binding });
    if (added.error) throw new Error(added.error.message ?? "无法建立看板桥接");
    connection.onEvent((method, params) => {
        if (method === "Runtime.bindingCalled") receive(page, channels, relay, params);
    });
    const shim = readFileSync(path.join(outputDir, "official", "inject.js"), "utf8");
    await evaluate(
        connection,
        `window.__officialPlatform = ${JSON.stringify(process.platform)}; window.__officialBridgeSend = window[${JSON.stringify(binding)}];\n${shim}`,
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
            const bootstrap = await window.electronBridge.getInitialSidebarBootstrap?.();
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
    const entry = `document.querySelector('[data-codex-enhancer-item="session-board"], [data-codex-enhancer-product-mode]')`;
    const mounted = `Boolean(${ownsBridge(binding)} && window.__officialBridgeHost && window.__officialBridgeHost === window.__codexEnhancerHost && ${entry}?.isConnected)`;
    const ready = await pollOfficial(
        10000,
        async () => (await evaluate<boolean>(connection, mounted, 5000)) || undefined,
    );
    if (!ready) throw new Error("会话看板入口没有出现在原生侧栏");
}

function monitorBridge(page: OfficialPage, signal: AbortSignal, current: () => boolean) {
    const { connection, binding } = page;
    const controller = new AbortController();
    const stop = () => controller.abort();
    const off = connection.onEvent((method) => {
        if (method === null || method === "Page.loadEventFired") stop();
    });
    const ended = AbortSignal.any([signal, controller.signal]);
    const done = (async () => {
        try {
            while (!ended.aborted) {
                await delay(3000, undefined, { signal: ended });
                if (!current()) break;
                const renewed = await evaluate<boolean>(
                    connection,
                    `${ownsBridge(binding)} && window.__officialBridgePulse?.()`,
                    5000,
                );
                if (renewed !== true) break;
            }
        } catch {
            return;
        } finally {
            off();
            if (!ended.aborted) connection.close();
            stop();
        }
    })();
    return { stop, done, ended };
}

async function attachOnce(
    launch: OfficialLaunch,
    pageId: string,
    watches: WindowWatches,
    channels: OfficialChannels,
    signal: AbortSignal,
    relay: OfficialRelay | undefined,
    ready: (port: number) => void,
) {
    const attached = await attachOfficial(launch.pid, pageId, undefined, launch);
    const binding = `__officialBridgeSend_${randomUUID().replaceAll("-", "")}`;
    const page = { connection: attached.connection, binding, watches };
    try {
        signal.throwIfAborted();
        const fresh = await evaluate<boolean>(
            attached.connection,
            '!Object.hasOwn(window,"__codexEnhancerTodoNative")',
        );
        if (!fresh) throw new Error("旧版编辑器仍在运行，请先保存输入并退出旧窗口。");
        const available = await evaluate<boolean>(
            attached.connection,
            'window.top === window && typeof window.electronBridge?.sendMessageFromView === "function" && !window.__officialBridgeInstalled && !window.__codexEnhancerHost',
        );
        if (!available) throw new Error("当前窗口已有增强能力或原生桥接尚未就绪。");
        const owner = await sidebarContext(attached.connection);
        if (!owner.accountId || !owner.userId) throw new Error("请先在官方窗口中完成登录");
        signal.throwIfAborted();
        const lease = monitorBridge(page, signal, attached.current);
        try {
            await inject(page, channels, relay);
            const actual = await sidebarContext(attached.connection);
            if (owner.accountId !== actual.accountId || owner.userId !== actual.userId)
                throw new Error("官方账号已更换");
            lease.ended.throwIfAborted();
            if (!attached.current()) throw new Error("官方窗口连接已变更");
            channels.pages.add(page);
            ready(attached.port);
            await lease.done;
        } finally {
            lease.stop();
        }
    } finally {
        channels.pages.delete(page);
        await evaluate(
            attached.connection,
            `${ownsBridge(binding)} && window.__officialBridgeStop?.()`,
            1000,
        ).catch(() => undefined);
        attached.connection.close();
        relay?.release(page);
    }
}

async function superviseOfficialWindows(
    launch: OfficialLaunch,
    controller: AbortController,
    attach: (id: string, watches: WindowWatches) => Promise<void>,
    ready: () => boolean,
) {
    const { signal } = controller;
    const windows = new Map<string, Promise<void>>();
    const watches = new Map<string, WindowWatches>();
    const readyDeadline = Date.now() + 30000;
    const ownsApp = () =>
        process.platform === "linux" ? ownsLinuxLaunch(launch) : isRunning(launch.pid);
    let port: number | null = null;
    function start(id: string) {
        if (signal.aborted || windows.has(id)) return;
        const owner = watches.get(id) ?? createWindowWatches();
        watches.set(id, owner);
        windows.set(
            id,
            attach(id, owner)
                .catch(async (error: unknown) => {
                    if (signal.aborted) return;
                    logBoard("board-attach-failed", { window: id, error: errorText(error) });
                    await delay(2000, undefined, { signal }).catch(() => undefined);
                })
                .finally(() => windows.delete(id)),
        );
    }
    function reconcile(pages: { id: string }[]) {
        for (const { id } of pages) start(id);
        for (const id of watches.keys())
            if (!windows.has(id) && !pages.some((page) => page.id === id)) watches.delete(id);
    }
    try {
        while (!signal.aborted && ownsApp()) {
            if (readPort(launch.dataDir) !== port) port = officialPort(launch);
            reconcile(await findCodexPages(port));
            if (!ready() && !signal.aborted && Date.now() >= readyDeadline)
                throw new Error("官方 Codex 窗口没有在限定时间内挂载看板");
            await delay(1000, undefined, { signal }).catch(() => undefined);
        }
    } finally {
        controller.abort();
        await Promise.allSettled(windows.values());
    }
}

async function runOfficialBoard(expected: string | undefined): Promise<void> {
    const launch = readLaunch();
    if (!launch || (expected && expected !== JSON.stringify(launch)))
        throw new Error("请先通过看板启动器启动官方 Codex");
    const created =
        process.platform === "win32"
            ? windowsProcessCreated(process.pid)
            : process.platform === "linux"
              ? linuxProcess(process.pid)?.created
              : null;
    if (process.platform !== "darwin" && !created) throw new Error("无法确认看板服务进程");
    const directory = path.join(stateDir, "session-board");
    function publishBoardEvent(channel: string, value: unknown) {
        for (const page of channels.pages)
            void deliverBoardEvent(page, channel, value).catch(() => {});
    }
    const channels = officialBoardChannels(directory, {
        confirmation: (revision) => publishBoardEvent(cloudConfirmationChannel, revision),
        recordsChanged: () => publishBoardEvent(cloudRecordsChangedChannel, null),
    });
    const supportsRelay = process.platform !== "win32";
    const relay = supportsRelay
        ? createBoardRelay<OfficialPage>(directory, async (page, request) => {
              const delivered = await deliverBoardEvent(
                  page,
                  "codex-enhancer:board-relay",
                  request,
              );
              if (!delivered) throw new Error("Codex 看板已重新连接，请重试");
          })
        : undefined;
    const controller = new AbortController();
    const { signal } = controller;
    const stop = () => controller.abort();
    const server = await relay?.listen(logBoard).catch((error: unknown) => {
        if (process.platform === "linux") throw error;
        logBoard("board-listen-failed", { error: errorText(error) });
    });
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    let ready = false;
    const abandoned = () => {
        if (!ready) stop();
    };
    if (expected) {
        process.once("disconnect", abandoned);
        if (!process.connected) stop();
    }
    const mounted = (window: string, boundPort: number) => {
        if (!ready) {
            writeBoard({
                sessionProtocol,
                pid: process.pid,
                appPid: launch.pid,
                port: boundPort,
                startedAt: new Date().toISOString(),
                ...(created ? { created } : {}),
            });
            ready = true;
        }
        logBoard("board-injected", { window, appPid: launch.pid, port: boundPort });
    };
    try {
        await superviseOfficialWindows(
            launch,
            controller,
            (id, watches) =>
                attachOnce(launch, id, watches, channels, signal, relay, (port) =>
                    mounted(id, port),
                ),
            () => ready,
        );
    } finally {
        if (readBoard()?.pid === process.pid) clearBoard();
        process.removeListener("disconnect", abandoned);
        process.removeListener("SIGINT", stop);
        process.removeListener("SIGTERM", stop);
        await server?.close();
    }
    logBoard("board-stopped", { pid: process.pid });
}

export async function serveOfficialBoard(expected?: string): Promise<void> {
    try {
        await runOfficialBoard(expected);
    } catch (error) {
        logBoard("serve-failed", {
            error: errorText(error),
            stack: error instanceof Error ? (error.stack ?? null) : null,
        });
        throw error;
    }
}

function currentService(appPid: number) {
    const service = readBoard();
    if (!service || service.appPid !== appPid || !boardRunning(service)) return;
    if (service.sessionProtocol !== sessionProtocol)
        throw new Error("请先保存输入并退出旧版增强窗口，再启动当前版本。");
    return service;
}

export async function startOfficialBoard(appPid: number): Promise<BoardService> {
    const active = currentService(appPid);
    if (active) return active;
    mkdirSync(logs, { recursive: true, mode: 0o700 });
    const launch = readLaunch();
    if (launch?.pid !== appPid || !officialPort(launch)) throw new Error("官方启动实例已失效");
    const child = spawn(
        process.execPath,
        [path.join(outputDir, "bin", "codex-enhancer.js"), "official", "serve"],
        {
            cwd: path.dirname(outputDir),
            env: process.env,
            detached: true,
            windowsHide: true,
            stdio: ["ignore", "ignore", "ignore", "ipc"],
        },
    );
    let failed = false;
    child.once("error", () => {
        failed = true;
    });
    try {
        child.send(JSON.stringify(launch));
        const service = await pollOfficial(35000, () => {
            if (failed || child.exitCode !== null || child.signalCode !== null) return null;
            return currentService(appPid);
        });
        if (!service || service.pid !== child.pid)
            throw new Error(`看板服务没有启动，请查看 ${logPath}`);
        return service;
    } finally {
        if (child.connected) child.disconnect();
        child.unref();
    }
}

export async function boardStatus() {
    const service = readBoard();
    const running = service !== null && boardRunning(service);
    if (!running) return { service, running, injected: false };
    const probe = await probeOfficial(service.appPid).catch(() => null);
    for (const { id } of probe?.pages ?? []) {
        const injected = await withOfficialAttachment(
            service.appPid,
            ({ connection }) =>
                evaluate<boolean>(connection, "Boolean(window.__codexEnhancerHost)", 4000),
            id,
        ).catch(() => false);
        if (injected) return { service, running, injected };
    }
    return { service, running, injected: false };
}

export async function stopOfficialBoard(): Promise<boolean> {
    const service = readBoard();
    if (!service) return false;
    await stopProcess(service.pid, () => boardRunning(service));
    clearBoard();
    return true;
}
