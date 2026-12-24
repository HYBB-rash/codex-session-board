import { channel } from "node:diagnostics_channel";
import { Socket } from "node:net";
import type { SidebarContext } from "../../extensions/desktop/connection.js";
import type { ContextStage } from "../../extensions/desktop/world.js";
import { desktopContextSource, desktopWorldSource } from "../../extensions/desktop/world-source.js";
import { connectionIssue, connectionText } from "../../i18n/command/connection.js";
import { pendingRequests, withTimeout } from "../../runtime/requests.js";
import { bindDocument } from "./document.js";
import {
    afterTargetReads,
    inspectPort,
    type OfficialLaunch,
    probeOfficial,
    readLaunch,
} from "./launch.js";
import { launcherFault, safeFault } from "./proof.js";
import type { PageTrace } from "./trace.js";

export interface CdpReply {
    id?: number;
    method?: string;
    params?: unknown;
    result?: unknown;
    error?: { code?: number; message?: string };
}

export interface CdpConnection {
    call(method: string, params?: object, timeoutMs?: number): Promise<CdpReply>;
    onEvent(listener: (method: string | null, params: unknown) => void): () => void;
    close(): void;
}

function replyError(reply: CdpReply): string | null {
    if (reply.error)
        return (
            reply.error.message ?? connectionText("cdp", { code: String(reply.error.code ?? "—") })
        );
    return null;
}

type VerifyPeer = (localPort: number) => boolean;

function trackLocalUpgrades(endpoint: URL) {
    const headers = channel("undici:client:sendHeaders");
    const sockets = new Map<number, Socket>();
    function track(value: unknown) {
        const { request, socket } = value as {
            request?: { upgrade?: string; path?: string };
            socket?: Socket;
        };
        if (
            request?.upgrade === "websocket" &&
            request.path === endpoint.pathname &&
            socket instanceof Socket &&
            socket.localAddress === "127.0.0.1" &&
            socket.remoteAddress === "127.0.0.1" &&
            socket.remotePort === Number(endpoint.port || 80) &&
            socket.localPort
        )
            sockets.set(socket.localPort, socket);
    }
    headers.subscribe(track);
    return { sockets, unsubscribe: () => headers.unsubscribe(track) };
}

function closePageSocket(socket: WebSocket, transport?: Socket, trace?: PageTrace) {
    socket.close();
    if (!transport || transport.destroyed) return;
    const started = performance.now();
    const force = setTimeout(() => {
        if (transport.destroyed) return;
        transport.destroy();
        trace?.event("page-transport-released", {
            durationMs: Math.round(performance.now() - started),
        });
    }, 500);
    force.unref();
    transport.once("close", () => clearTimeout(force));
}

async function openSocket(
    endpoint: URL,
    timeoutMs: number,
    verify?: VerifyPeer,
    trace?: PageTrace,
) {
    const upgrades = verify ? trackLocalUpgrades(endpoint) : undefined;
    const openings = channel("undici:websocket:open");
    let socket: WebSocket;
    let transport: Socket | undefined;
    let clientPort: number | undefined;
    function observe(value: unknown) {
        const { websocket, address } = value as {
            websocket?: WebSocket;
            address?: { address: string; family: string; port: number };
        };
        if (
            websocket === socket &&
            address?.address === "127.0.0.1" &&
            address.family === "IPv4" &&
            Number.isSafeInteger(address.port)
        ) {
            clientPort = address.port;
            transport = upgrades?.sockets.get(address.port);
        }
    }
    if (verify) openings.subscribe(observe);
    socket = new WebSocket(endpoint);
    const handshake = new AbortController();
    const options = { signal: handshake.signal };
    const opened = new Promise<WebSocket>((resolve, reject) => {
        socket.addEventListener("open", () => resolve(socket), options);
        socket.addEventListener(
            "error",
            () => reject(launcherFault("handshake", connectionText("handshake"))),
            options,
        );
    });
    try {
        await withTimeout(opened, timeoutMs, () =>
            launcherFault("timeout", connectionText("timeout")),
        );
        if (verify) {
            const local = clientPort;
            if (!local || !(await afterTargetReads(() => verify(local))))
                throw launcherFault("ownership", connectionText("ownership"));
        }
        return { socket, closeSocket: () => closePageSocket(socket, transport, trace) };
    } catch (error) {
        closePageSocket(socket, transport, trace);
        throw error;
    } finally {
        upgrades?.unsubscribe();
        if (verify) openings.unsubscribe(observe);
        handshake.abort();
    }
}

export async function connect(
    webSocketDebuggerUrl: string,
    timeoutMs = 4000,
    verify?: VerifyPeer,
    trace?: PageTrace,
): Promise<CdpConnection> {
    const endpoint = new URL(webSocketDebuggerUrl);
    if (
        endpoint.protocol !== "ws:" ||
        endpoint.hostname !== "127.0.0.1" ||
        endpoint.username ||
        endpoint.password ||
        endpoint.hash ||
        endpoint.search
    )
        throw connectionIssue("loopback");
    const { socket, closeSocket } = await openSocket(endpoint, timeoutMs, verify, trace);
    const pending = pendingRequests<number, CdpReply>();
    const events = new Set<Parameters<CdpConnection["onEvent"]>[0]>();
    let disconnected = false;
    let sequence = 0;
    socket.addEventListener("message", ({ data }) => {
        let reply: CdpReply;
        try {
            reply = JSON.parse(String(data)) as CdpReply;
            if (!reply || typeof reply !== "object") return close();
        } catch {
            return close();
        }
        if (typeof reply.id === "number") {
            pending.take(reply.id)?.resolve(reply);
            return;
        }
        if (typeof reply.method !== "string") return;
        for (const listener of events) listener(reply.method, reply.params);
    });
    const closed = () => launcherFault("disconnected", connectionText("disconnected"));
    function close(): void {
        if (disconnected) return;
        disconnected = true;
        closeSocket();
        pending.cancel(closed);
        for (const listener of events) listener(null, undefined);
    }
    socket.addEventListener("close", close, { once: true });
    function call(method: string, params: object = {}, callTimeoutMs = 10000): Promise<CdpReply> {
        if (disconnected) return Promise.reject(closed());
        const id = ++sequence;
        return pending.request(
            id,
            undefined,
            callTimeoutMs,
            () => launcherFault("timeout", connectionText("commandTimeout", { method })),
            () => socket.send(JSON.stringify({ id, method, params })),
        );
    }
    const onEvent: CdpConnection["onEvent"] = (listener) => {
        events.add(listener);
        return () => events.delete(listener);
    };
    return { call, close, onEvent };
}

export async function evaluate<T>(
    connection: CdpConnection,
    expression: string,
    timeoutMs = 15000,
): Promise<T> {
    const reply = await connection.call(
        "Runtime.evaluate",
        { expression, awaitPromise: true, returnByValue: true },
        timeoutMs,
    );
    const failure = replyError(reply);
    if (failure) throw new Error(failure);
    const outcome = reply.result as
        | {
              result?: { value?: unknown };
              exceptionDetails?: { text?: string; exception?: { description?: string } };
          }
        | undefined;
    if (outcome?.exceptionDetails)
        throw new Error(
            outcome.exceptionDetails.exception?.description ??
                outcome.exceptionDetails.text ??
                connectionText("refused"),
        );
    return outcome?.result?.value as T;
}

export async function attachOfficial(
    expectedPid?: number,
    pageId?: string,
    receiptDirectory?: string,
    expected?: OfficialLaunch,
    trace?: PageTrace,
): Promise<{
    connection: CdpConnection;
    current(): boolean;
    port: number;
    page: { id: string; url: string; webSocketDebuggerUrl: string };
}> {
    const { launch, running, port, pages } = await probeOfficial(
        expectedPid,
        receiptDirectory,
        (fault) => trace?.end(fault.reason, fault),
    );
    if (!launch) {
        trace?.end("launch-receipt");
        throw connectionIssue("noLaunch");
    }
    if (!running) throw connectionIssue("exited");
    if (port === null) throw connectionIssue("noPort");
    if (pageId === undefined && pages.length > 1) throw connectionIssue("ambiguous");
    const page = pageId === undefined ? pages[0] : pages.find(({ id }) => id === pageId);
    if (!page) {
        trace?.end("target-missing");
        throw connectionIssue("notReady");
    }
    const receipt = JSON.stringify(launch);
    if (expected && JSON.stringify(expected) !== receipt) {
        trace?.end("launch-receipt");
        throw connectionIssue("replaced");
    }
    let local = 0;
    const current = () => {
        if (JSON.stringify(readLaunch(receiptDirectory)) !== receipt) {
            trace?.end("launch-receipt");
            return false;
        }
        const read = () => inspectPort(launch, port, local);
        return trace ? trace.connection(read) : read().port === port;
    };
    trace?.stage("connect");
    const socket = await connect(
        page.webSocketDebuggerUrl,
        4000,
        (clientPort) => {
            local = clientPort;
            return current();
        },
        trace,
    );
    try {
        trace?.stage("bind-document");
        const connection = await bindDocument(socket, page.id, trace);
        if (!(await afterTargetReads(current)))
            throw launcherFault("ownership", connectionText("ownership"));
        return { connection, port, page, current };
    } catch (error) {
        trace?.end("document-bind-failed", { error: safeFault(error) });
        socket.close();
        throw error;
    }
}

export async function withOfficialAttachment<Result>(
    expectedPid: number | undefined,
    run: (attachment: Awaited<ReturnType<typeof attachOfficial>>) => Promise<Result>,
    pageId?: string,
    receiptDirectory?: string,
): Promise<Result> {
    const attachment = await attachOfficial(expectedPid, pageId, receiptDirectory);
    try {
        return await run(attachment);
    } finally {
        attachment.connection.close();
    }
}

const contextStages = [
    "window",
    "modules",
    "workspace",
    "fiber",
    "app-scope",
    "account-atoms",
    "account-read",
    "sign-in",
    "sections",
    "remote-names",
    "ready",
] as const satisfies readonly ContextStage[];

function contextEvidence(sample: unknown) {
    const raw = (sample as { stage?: unknown } | null)?.stage;
    const index = contextStages.findIndex((name) => name === raw);
    const stage = contextStages[index] ?? "invalid";
    function observed(name: "workspace" | "fiber" | "app-scope") {
        const at = contextStages.indexOf(name);
        return index < at ? null : index > at;
    }
    return {
        stage,
        workspace: observed("workspace"),
        fiber: observed("fiber"),
        appScope: observed("app-scope"),
    };
}

async function sampledContext(
    connection: CdpConnection,
    report: (sample: ReturnType<typeof contextEvidence>) => void,
) {
    const sample = await evaluate<unknown>(connection, desktopContextSource());
    const check = contextEvidence(sample);
    report(check);
    if (check.stage !== "ready") throw connectionIssue("context", { stage: check.stage });
    return (sample as { value?: unknown }).value;
}

export async function sidebarContext(
    connection: CdpConnection,
    report?: Parameters<typeof sampledContext>[1],
): Promise<SidebarContext> {
    const value = report
        ? await sampledContext(connection, report)
        : await evaluate<unknown>(connection, desktopWorldSource({ kind: "context" }));
    if (
        typeof value !== "object" ||
        value === null ||
        typeof (value as SidebarContext).accountId !== "string" ||
        typeof (value as SidebarContext).userId !== "string" ||
        !Array.isArray((value as SidebarContext).sections)
    )
        throw connectionIssue("sidebar");
    return value as SidebarContext;
}
