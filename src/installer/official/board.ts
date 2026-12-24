import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { processStartIdentity } from "../../compat/service/process.js";
import { errorText } from "../../error-text.js";
import { clientUpdateChannel } from "../../extensions/client-updates.js";
import { boardSidebarItem } from "../../extensions/sidebar-item.js";
import { controllerIssue, controllerText } from "../../i18n/command/controller.js";
import { compatIssue, compatPrefix } from "../../i18n/wire/compat.js";
import { createBoardAuthority } from "../../runtime/board/authority/ports/host.js";
import { createBoardRelay } from "../../runtime/board/broker.js";
import {
    cloudConfirmationChannel,
    cloudRecordsChangedChannel,
} from "../../runtime/board/cloud-confirmation.js";
import { createWindowWatches, fileWatchChannel } from "../../runtime/board/file-watches.js";
import { sha256File } from "../file-hash.js";
import { bundledDesktop, logs, outputDir, windowStateDir } from "../paths.js";
import { releaseManifestPath, sessionProtocol } from "../release/manifest.js";
import { boardUpdateStatus } from "../release/store.js";
import {
    attachOfficial,
    type CdpConnection,
    evaluate,
    sidebarContext,
    withOfficialAttachment,
} from "./attach.js";
import { desktopUpdates } from "./client-updates.js";
import { requireIsolatedState, requireTrustedDevice } from "./control.js";
import { boardUnavailable } from "./desktop-failure.js";
import {
    afterTargetReads,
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
    type PageTrace,
    pageTrace,
} from "./trace.js";
import { windowsProcessCreated } from "./windows.js";

export { logBoard };

export interface BoardService {
    installedRelease?: string;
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
    events?: { confirmation(revision: number): void; recordsChanged(): void; updateReady?(): void },
    clientStartedAt?: number,
) {
    return {
        ...createBoardAuthority(directory, "official", events, clientStartedAt),
        pages: new Set<OfficialPage>(),
        updateReady: events?.updateReady,
    };
}

type OfficialChannels = ReturnType<typeof officialBoardChannels>;

type WindowWatches = ReturnType<typeof createWindowWatches>;
type OfficialPage = {
    connection: CdpConnection;
    binding: string;
    watches?: WindowWatches;
    proof?: () => void;
};
type OfficialRelay = ReturnType<typeof createBoardRelay<OfficialPage>>;

const item = boardSidebarItem();
const installedRelease = bundledDesktop
    ? sha256File(releaseManifestPath(path.dirname(outputDir)))
    : undefined;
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
    ).catch((error: unknown) => logBoard("bridge-reply-failed", { error: safeFault(error) }));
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
                if (!(${ownsBridge(binding)})) throw new Error(${JSON.stringify(compatIssue.reconnected)});
                const value = await (${script});
                if (!(${ownsBridge(binding)})) throw new Error(${JSON.stringify(compatIssue.reconnected)});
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
            throw new Error(compatPrefix.channel + channel);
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
            case clientUpdateChannel:
                if (request.args.length === 0) channels.updateReady?.();
                break;
            case "codex-enhancer:proof":
                page.proof?.();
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
    trace: PageTrace,
): Promise<void> {
    const { connection, binding } = page;
    trace.stage("add-binding");
    const added = await connection.call("Runtime.addBinding", { name: binding });
    if (added.error) throw new Error(added.error.message ?? controllerText("noBridge"));
    connection.onEvent((method, params) => {
        if (!signal.aborted && method === "Runtime.bindingCalled")
            receive(page, channels, relay, params);
    });
    trace.stage("bridge");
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
    if (!installed) throw controllerIssue("refused");
    trace.stage("sidebar-bootstrap");
    await evaluate(
        connection,
        `(async () => {
            const bootstrap = await window.electronBridge.getInitialSidebarBootstrap?.();
            if (!(${ownsBridge(binding)})) throw new Error(${JSON.stringify(controllerText("replaced"))});
            window.__officialBootstrap = bootstrap;
            return true;
        })()`,
        20000,
    );
    signal.throwIfAborted();
    trace.stage("preload");
    const preload = readFileSync(path.join(outputDir, "runtime", "preload.js"), "utf8");
    await evaluate(
        connection,
        `(() => {
            if (!(${ownsBridge(binding)})) throw new Error(${JSON.stringify(controllerText("replaced"))});
            const module = { exports: {} };
            (function (require, module, exports) {\n${preload}\n})(window.__officialRequire, module, module.exports);
            window.__officialBridgeHost = window.__codexEnhancerHost;
            return true;
        })()`,
        30000,
    );
    trace.stage("sidebar-mount");
    const ready = await pollOfficial(10000, async () => {
        signal.throwIfAborted();
        return (await readMountedSidebar(connection, binding)) === true || undefined;
    });
    if (!ready) throw controllerIssue("notMounted");
}

function readPageContext(
    connection: CdpConnection,
    trace: PageTrace,
    phase: "before-inject" | "after-inject" | "monitor",
) {
    const start = performance.now();
    return sidebarContext(connection, (check) => {
        const durationMs = Math.round(performance.now() - start);
        if (check.stage !== "ready") {
            trace.end("context-unavailable", { ...check, phase, durationMs });
        } else if (phase !== "monitor")
            trace.event("context-ready", { ...check, phase, durationMs });
    });
}

function monitorBridge(
    page: OfficialPage,
    signal: AbortSignal,
    current: () => boolean,
    owner: { accountId: string; userId: string },
    trace: PageTrace,
) {
    const { connection, binding } = page;
    const controller = new AbortController();
    const stop = () => controller.abort();
    const off = connection.onEvent((method) => {
        if (method === null || method === "Page.loadEventFired") {
            trace.end(method ?? "transport-closed");
            stop();
        }
    });
    const ended = AbortSignal.any([signal, controller.signal]);
    let check = "peer";
    async function renew() {
        check = "peer";
        if (!(await afterTargetReads(current)) || ended.aborted) return false;
        check = "context";
        const now = await readPageContext(connection, trace, "monitor");
        if (ended.aborted) return false;
        if (now.accountId !== owner.accountId || now.userId !== owner.userId) {
            trace.end("account-changed");
            return false;
        }
        check = "pulse";
        const renewed = await evaluate<boolean>(
            connection,
            `${ownsBridge(binding)} && window.__officialBridgePulse?.()`,
            5000,
        );
        if (renewed !== true) trace.end("pulse-refused");
        return renewed === true;
    }
    const done = (async () => {
        try {
            while (!ended.aborted) {
                await delay(3000, undefined, { signal: ended });
                if (!(await renew())) break;
            }
        } catch (error) {
            if (!ended.aborted) trace.end("monitor-failed", { check, error: safeFault(error) });
        } finally {
            off();
            stop();
        }
    })();
    return { stop, done, ended };
}

export async function requireVacantWindow(connection: CdpConnection, trace?: PageTrace) {
    trace?.stage("legacy-editor");
    const fresh = await evaluate<boolean>(
        connection,
        '!Object.hasOwn(window,"__codexEnhancerTodoNative")',
    );
    if (!fresh) throw controllerIssue("editor");
    trace?.stage("native-bridge");
    const available = await evaluate<boolean>(
        connection,
        'window.top === window && typeof window.electronBridge?.sendMessageFromView === "function" && !window.__officialBridgeInstalled && !window.__codexEnhancerHost',
    );
    if (!available) throw controllerIssue("notVacant");
}

async function attachOnce(
    launch: OfficialLaunch,
    pageId: string,
    watches: WindowWatches,
    channels: OfficialChannels,
    signal: AbortSignal,
    relay: OfficialRelay | undefined,
    ready: (port: number) => void,
    trace: PageTrace,
) {
    const attached = await attachOfficial(launch.pid, pageId, undefined, launch, trace);
    const binding = `__officialBridgeSend_${randomUUID().replaceAll("-", "")}`;
    const page: OfficialPage = {
        connection: attached.connection,
        binding,
        watches,
        proof() {
            delete page.proof;
            trace.event("proof", { received: true });
        },
    };
    try {
        signal.throwIfAborted();
        await requireVacantWindow(attached.connection, trace);
        trace.stage("before-inject");
        const owner = await readPageContext(attached.connection, trace, "before-inject");
        if (!owner.accountId || !owner.userId) throw controllerIssue("login");
        signal.throwIfAborted();
        const lease = monitorBridge(page, signal, attached.current, owner, trace);
        try {
            await inject(page, channels, relay, lease.ended, trace);
            trace.stage("after-inject");
            const actual = await readPageContext(attached.connection, trace, "after-inject");
            if (owner.accountId !== actual.accountId || owner.userId !== actual.userId) {
                trace.end("account-changed");
                throw controllerIssue("account");
            }
            lease.ended.throwIfAborted();
            if (!(await afterTargetReads(attached.current))) throw controllerIssue("connection");
            lease.ended.throwIfAborted();
            channels.pages.add(page);
            trace.stage("publish-receipt");
            ready(attached.port);
            trace.ready(launch.pid);
            await lease.done;
        } finally {
            lease.stop();
        }
    } catch (error) {
        trace.end("attach-failed", { error: safeFault(error) });
        throw error;
    } finally {
        trace.end("lease-ended");
        channels.pages.delete(page);
        if (await afterTargetReads(attached.current))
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

function discoverPages(trace: BoardTrace) {
    let previous = "";
    return async (port: number) => {
        const start = performance.now();
        let error: string | undefined;
        const pages = await findCodexPages(port, (reason) => {
            error = reason;
        });
        const status = error ?? String(pages.length);
        if (status !== previous) {
            previous = status;
            trace.event("target-list", {
                count: pages.length,
                error,
                durationMs: Math.round(performance.now() - start),
            });
        }
        return pages;
    };
}

async function superviseOfficialWindows(
    trace: BoardTrace,
    samplePort: ReturnType<typeof controllerPort>,
    controller: AbortController,
    attach: (
        id: string,
        watches: WindowWatches,
        signal: AbortSignal,
        page: PageTrace,
    ) => Promise<void>,
    current: () => boolean,
    mounted: () => boolean,
) {
    const { signal } = controller;
    const windows = new Map<string, { end: AbortController; done: Promise<void> }>();
    const expired = mountDeadline(process.platform, Date.now());
    const discover = discoverPages(trace);
    let attempt = 0;
    function start(id: string) {
        if (signal.aborted || windows.has(id)) return;
        const end = new AbortController();
        const lifetime = AbortSignal.any([end.signal, signal]);
        const page = pageTrace(trace, id, ++attempt);
        const retired = () => page.end(signal.aborted ? "controller-stopping" : "target-absent");
        lifetime.addEventListener("abort", retired, { once: true });
        const done = attach(id, createWindowWatches(), lifetime, page)
            .catch(async (error: unknown) => {
                page.end("attach-failed", { error: safeFault(error) });
                if (lifetime.aborted) return;
                await delay(2000, undefined, { signal: lifetime }).catch(() => undefined);
            })
            .finally(() => {
                lifetime.removeEventListener("abort", retired);
                windows.delete(id);
                page.event("page-retired");
            });
        windows.set(id, { end, done });
    }
    function reconcile(pages: { id: string }[]) {
        for (const [id, job] of windows) if (!pages.some((page) => page.id === id)) job.end.abort();
        for (const { id } of pages) start(id);
    }
    function currentPort(phase: "before-targets" | "after-targets") {
        return afterTargetReads(() => (!signal.aborted && current() ? samplePort(phase) : null));
    }
    try {
        while (!signal.aborted) {
            const port = await currentPort("before-targets");
            if (port === null) break;
            const pages = await discover(port);
            if ((await currentPort("after-targets")) === null) break;
            reconcile(pages);
            if (expired(Date.now(), mounted())) {
                trace.stop("mount-timeout");
                throw controllerIssue("timeout");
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
        throw controllerIssue("noLauncher");
    }
    const samplePort = controllerPort(trace, () => inspectPort(launch));
    if (!samplePort("startup")) throw controllerIssue("noLauncher");
    const created = controllerBirth(process.pid);
    if (!created) {
        trace.stop("process-birth", { phase: "controller" });
        throw controllerIssue("unverified");
    }
    trace.identity(launch, created);
    const instance = randomUUID();
    const directory = path.join(windowStateDir, "session-board");
    function publishBoardEvent(channel: string, value: unknown) {
        for (const page of channels.pages)
            void deliverBoardEvent(page, channel, value).catch(() => {});
    }
    const update = desktopUpdates(launch.build);
    const channels = officialBoardChannels(
        directory,
        {
            confirmation: (revision) => publishBoardEvent(cloudConfirmationChannel, revision),
            recordsChanged: () => publishBoardEvent(cloudRecordsChangedChannel, null),
            updateReady: () => update?.ready(),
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
              if (!delivered) throw new Error(compatIssue.reconnected);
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
    const mounted = (boundPort: number) => {
        if (!ready) {
            writeBoard({
                sessionProtocol,
                ...(installedRelease && { installedRelease }),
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
    };
    try {
        await superviseOfficialWindows(
            trace,
            samplePort,
            controller,
            (id, watches, signal, page) =>
                attachOnce(launch, id, watches, channels, signal, relay, mounted, page),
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
        update?.retired(trace.reason);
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
        service.installedRelease !== installedRelease ||
        !boardRunning(service) ||
        service.appPid !== appPid ||
        service.hostStartedAt !== readLaunch()?.startedAt
    )
        throw controllerIssue("previous");
    return service;
}

export async function startOfficialBoard(
    appPid: number,
    trace = boardTrace("launcher"),
): Promise<BoardService> {
    const active = currentService(appPid);
    if (active) {
        if (!(await boardStatus()).injected) throw controllerIssue("noWindow");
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
        throw controllerIssue("invalid");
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
            throw boardUnavailable(controllerText("notStarted", { path: boardLogPath }));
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
    if (!stopped) throw controllerIssue("stop");
    return true;
}
