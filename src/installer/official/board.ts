import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { processStartIdentity } from "../../compat/service/process.js";
import { errorText } from "../../error-text.js";
import { boardSidebarItem } from "../../extensions/sidebar-item.js";
import { createBoardAuthority } from "../../runtime/board/authority/ports/host.js";
import { createBoardRelay } from "../../runtime/board/broker.js";
import {
    cloudConfirmationChannel,
    cloudRecordsChangedChannel,
} from "../../runtime/board/cloud-confirmation.js";
import { createWindowWatches, fileWatchChannel } from "../../runtime/board/file-watches.js";
import { logs, outputDir, windowStateDir } from "../paths.js";
import { sessionProtocol } from "../release/manifest.js";
import { boardUpdateStatus } from "../release/store.js";
import {
    attachOfficial,
    type CdpConnection,
    evaluate,
    sidebarContext,
    withOfficialAttachment,
} from "./attach.js";
import { requireIsolatedState, requireTrustedDevice } from "./control.js";
import {
    findCodexPages,
    inspectPort,
    isRunning,
    type OfficialLaunch,
    officialReceipt,
    pollOfficial,
    probeOfficial,
    readLaunch,
} from "./launch.js";
import { safeFault } from "./proof.js";
import {
    type BoardTrace,
    boardLogPath,
    boardTrace,
    controllerPort,
    logBoard,
    observeChild,
} from "./trace.js";
import { windowsProcessCreated } from "./windows.js";

export { logBoard };

export interface BoardService {
    sessionProtocol?: number;
    pid: number;
    appPid: number;
    port: number;
    startedAt: string;
    created?: string;
    instance?: string;
    hostStartedAt?: string;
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
    clientStartedAt?: number,
) {
    return {
        ...createBoardAuthority(directory, "official", events, clientStartedAt),
        pages: new Set<OfficialPage>(),
    };
}

type OfficialChannels = ReturnType<typeof officialBoardChannels>;

type WindowWatches = ReturnType<typeof createWindowWatches>;
type OfficialPage = { connection: CdpConnection; binding: string; watches?: WindowWatches };
type OfficialRelay = ReturnType<typeof createBoardRelay<OfficialPage>>;

const item = boardSidebarItem();
const mountedHost =
    "window.__officialBridgeInstalled === true && window.__officialBridgeHost && window.__officialBridgeHost === window.__codexEnhancerHost && window.__officialBridgeHost.sidebarMounted?.() === true";

const {
    read: readBoard,
    write: writeBoard,
    clear: clearBoard,
} = officialReceipt<BoardService>(
    "board.json",
    ({ appPid, port }) => typeof appPid === "number" && typeof port === "number",
);

const stopRequest = officialReceipt<BoardService>(
    "stop-request.json",
    ({ instance }) => typeof instance === "string",
);

function controllerBirth(pid: number) {
    return process.platform === "win32" ? windowsProcessCreated(pid) : processStartIdentity(pid);
}

function boardRunning(service: BoardService): boolean {
    return Boolean(
        service.created &&
            service.instance &&
            isRunning(service.pid) &&
            controllerBirth(service.pid) === service.created,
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
                logBoard("proof", { received: true });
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

export function readMountedSidebar(connection: CdpConnection, binding?: string) {
    const owner = binding ? ownsBridge(binding) : "true";
    return evaluate<boolean>(connection, `Boolean(${owner} && ${mountedHost})`, 4000);
}

async function inject(
    page: OfficialPage,
    channels: OfficialChannels,
    relay: OfficialRelay | undefined,
    signal: AbortSignal,
): Promise<void> {
    const { connection, binding } = page;
    const added = await connection.call("Runtime.addBinding", { name: binding });
    if (added.error) throw new Error(added.error.message ?? "无法建立看板桥接");
    connection.onEvent((method, params) => {
        if (!signal.aborted && method === "Runtime.bindingCalled")
            receive(page, channels, relay, params);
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
    signal.throwIfAborted();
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
    const ready = await pollOfficial(10000, async () => {
        signal.throwIfAborted();
        return (await readMountedSidebar(connection, binding)) === true || undefined;
    });
    if (!ready) throw new Error("会话看板入口没有出现在原生侧栏");
}

function monitorBridge(
    page: OfficialPage,
    signal: AbortSignal,
    current: () => boolean,
    owner: { accountId: string; userId: string },
) {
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
                const now = await sidebarContext(connection);
                if (
                    now.accountId !== owner.accountId ||
                    now.userId !== owner.userId ||
                    ended.aborted
                )
                    break;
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
        const lease = monitorBridge(page, signal, attached.current, owner);
        try {
            await inject(page, channels, relay, lease.ended);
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
        if (attached.current())
            await evaluate(
                attached.connection,
                `${ownsBridge(binding)} && window.__officialBridgeStop?.()`,
                1000,
            ).catch(() => undefined);
        attached.connection.close();
        relay?.release(page);
    }
}

const reconnectMs = 30_000;

export function initialMountMs(platform: NodeJS.Platform) {
    return platform === "win32" ? 90_000 : reconnectMs;
}

export function mountDeadline(platform: NodeJS.Platform, startedAt: number) {
    let deadline = startedAt + initialMountMs(platform);
    return (now: number, mounted: boolean) => {
        if (mounted) deadline = now + reconnectMs;
        return now >= deadline;
    };
}

async function superviseOfficialWindows(
    trace: BoardTrace,
    samplePort: ReturnType<typeof controllerPort>,
    controller: AbortController,
    attach: (id: string, watches: WindowWatches, signal: AbortSignal) => Promise<void>,
    current: () => boolean,
    mounted: () => boolean,
) {
    const { signal } = controller;
    const windows = new Map<string, { end: AbortController; done: Promise<void> }>();
    const expired = mountDeadline(process.platform, Date.now());
    function start(id: string) {
        if (signal.aborted || windows.has(id)) return;
        const end = new AbortController();
        const lifetime = AbortSignal.any([end.signal, signal]);
        const done = attach(id, createWindowWatches(), lifetime)
            .catch(async (error: unknown) => {
                if (lifetime.aborted) return;
                logBoard("board-attach-failed", { window: id, error: errorText(error) });
                await delay(2000, undefined, { signal: lifetime }).catch(() => undefined);
            })
            .finally(() => windows.delete(id));
        windows.set(id, { end, done });
    }
    function reconcile(pages: { id: string }[]) {
        for (const [id, job] of windows) if (!pages.some((page) => page.id === id)) job.end.abort();
        for (const { id } of pages) start(id);
    }
    try {
        while (!signal.aborted && current()) {
            const port = samplePort("before-targets");
            if (port === null) break;
            const pages = await findCodexPages(port);
            if (!current() || samplePort("after-targets") === null) break;
            reconcile(pages);
            if (expired(Date.now(), mounted())) {
                trace.stop("mount-timeout");
                throw new Error("官方 Codex 窗口没有在限定时间内挂载看板");
            }
            await delay(1000, undefined, { signal }).catch(() => undefined);
        }
    } catch (error) {
        trace.stop("supervision-failed", { error: safeFault(error) });
        throw error;
    } finally {
        controller.abort();
        await Promise.allSettled([...windows.values()].map(({ done }) => done));
    }
}

function stillOwned(
    trace: BoardTrace,
    launch: OfficialLaunch,
    instance: string,
    ready: boolean,
    controlled: boolean,
) {
    if (controlled) {
        try {
            requireTrustedDevice();
            requireIsolatedState(windowStateDir);
        } catch (error) {
            trace.stop("host-identity", { stage: "local-policy", error: safeFault(error) });
            throw error;
        }
    }
    if (JSON.stringify(readLaunch()) !== JSON.stringify(launch)) trace.stop("launch-receipt");
    else if (ready && readBoard()?.instance !== instance) trace.stop("controller-receipt");
    else if (ready && stopRequest.read()?.instance === instance) trace.stop("stop-request");
    else return true;
    return false;
}

async function runOfficialBoard(expected: string | undefined, trace: BoardTrace): Promise<void> {
    const launch = readLaunch();
    if (!launch || (expected && expected !== JSON.stringify(launch))) {
        trace.stop("launch-receipt", { phase: "startup" });
        throw new Error("请先通过看板启动器启动官方 Codex");
    }
    const samplePort = controllerPort(trace, () => inspectPort(launch));
    if (!samplePort("startup")) throw new Error("请先通过看板启动器启动官方 Codex");
    const created = controllerBirth(process.pid);
    if (!created) {
        trace.stop("process-birth", { phase: "controller" });
        throw new Error("无法确认看板控制器进程");
    }
    trace.identity(launch, created);
    const instance = randomUUID();
    const directory = path.join(windowStateDir, "session-board");
    function publishBoardEvent(channel: string, value: unknown) {
        for (const page of channels.pages)
            void deliverBoardEvent(page, channel, value).catch(() => {});
    }
    const channels = officialBoardChannels(
        directory,
        {
            confirmation: (revision) => publishBoardEvent(cloudConfirmationChannel, revision),
            recordsChanged: () => publishBoardEvent(cloudRecordsChangedChannel, null),
        },
        Date.parse(launch.startedAt),
    );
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
    const stop = (signal: NodeJS.Signals) => {
        trace.stop("signal", { signal });
        controller.abort();
    };
    const server = await relay?.listen(logBoard).catch((error: unknown) => {
        if (process.platform === "linux") throw error;
        trace.event("board-listen-failed", { error: safeFault(error) });
    });
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    let ready = false;
    const abandoned = () => {
        trace.event("parent-disconnect", { ready });
        if (!ready) {
            trace.stop("parent-disconnected");
            controller.abort();
        }
    };
    if (expected) {
        process.once("disconnect", abandoned);
        if (!process.connected) abandoned();
    }
    const mounted = (window: string, boundPort: number) => {
        if (!ready) {
            writeBoard({
                sessionProtocol,
                pid: process.pid,
                appPid: launch.pid,
                port: boundPort,
                startedAt: new Date().toISOString(),
                created,
                instance,
                hostStartedAt: launch.startedAt,
            });
            ready = true;
        }
        trace.event("board-injected", { window, appPid: launch.pid });
    };
    try {
        await superviseOfficialWindows(
            trace,
            samplePort,
            controller,
            (id, watches, signal) =>
                attachOnce(launch, id, watches, channels, signal, relay, (port) =>
                    mounted(id, port),
                ),
            () => stillOwned(trace, launch, instance, ready, Boolean(expected)),
            () => channels.pages.size > 0,
        );
    } finally {
        if (readBoard()?.instance === instance) clearBoard();
        if (stopRequest.read()?.instance === instance) stopRequest.clear();
        process.removeListener("disconnect", abandoned);
        process.removeListener("SIGINT", stop);
        process.removeListener("SIGTERM", stop);
        await server?.close();
    }
}

export async function serveOfficialBoard(
    expected?: string,
    trace = boardTrace("controller"),
): Promise<void> {
    try {
        await runOfficialBoard(expected, trace);
    } catch (error) {
        trace.stop("startup-failed", { error: safeFault(error) });
        trace.failure("controller", error);
        throw error;
    } finally {
        trace.event("board-stopped", { reason: trace.reason });
    }
}

function currentService(appPid: number) {
    const service = readBoard();
    if (!service || !isRunning(service.pid)) return;
    if (
        service.sessionProtocol !== sessionProtocol ||
        !boardRunning(service) ||
        service.appPid !== appPid ||
        service.hostStartedAt !== readLaunch()?.startedAt
    )
        throw new Error("请先保存输入并退出旧版增强窗口，再启动当前版本。");
    return service;
}

export async function startOfficialBoard(
    appPid: number,
    trace = boardTrace("launcher"),
): Promise<BoardService> {
    const active = currentService(appPid);
    if (active) {
        if (!(await boardStatus()).injected)
            throw new Error("当前控制器没有可核实的增强窗口，请稍后重试。");
        trace.event("controller-reused", { childPid: active.pid });
        return active;
    }
    return startController(appPid, trace);
}

async function startController(appPid: number, trace: BoardTrace) {
    mkdirSync(logs, { recursive: true, mode: 0o700 });
    const launch = readLaunch();
    const ownership = launch?.pid === appPid ? inspectPort(launch) : null;
    if (!launch || !ownership?.port) {
        trace.event("launch-rejected", ownership?.fault ?? { reason: "launch-receipt" });
        throw new Error("官方启动实例已失效");
    }
    trace.identity(launch);
    const child = spawn(
        process.execPath,
        [path.join(outputDir, "bin", "codex-enhancer.js"), "official", "serve"],
        {
            cwd: path.dirname(outputDir),
            env: { ...process.env, CODEX_ENHANCER_LAUNCH_RUN: trace.run },
            detached: true,
            windowsHide: true,
            stdio: ["ignore", "ignore", "ignore", "ipc"],
        },
    );
    const exited = observeChild(child, trace);
    try {
        trace.event("handoff-sending");
        child.send(JSON.stringify(launch));
        const service = await pollOfficial(initialMountMs(process.platform) + 5000, () => {
            if (exited()) return null;
            return currentService(appPid);
        });
        if (!service || service.pid !== child.pid) {
            trace.event("handoff-rejected", {
                reason: exited()
                    ? "child-exited"
                    : service
                      ? "controller-receipt"
                      : "launcher-timeout",
            });
            throw new Error(`看板服务没有启动，请查看 ${boardLogPath}`);
        }
        trace.event("handoff-accepted", { childPid: service.pid });
        return service;
    } finally {
        trace.event("handoff-release", { connected: child.connected });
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
            ({ connection }) => readMountedSidebar(connection),
            id,
        ).catch(() => false);
        if (injected) return { service, running, injected };
    }
    return { service, running, injected: false };
}

export async function stopOfficialBoard(): Promise<boolean> {
    const service = readBoard();
    if (!service || !boardRunning(service)) return false;
    stopRequest.write(service);
    const stopped = await pollOfficial(10000, () =>
        readBoard()?.instance !== service.instance ? true : undefined,
    );
    if (!stopped) throw new Error("控制器没有确认退出。请从官方窗口完全退出 Codex。");
    return true;
}
