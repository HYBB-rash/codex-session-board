import { checkingInputReason, phaseIsFromTurn } from "../../extensions/activity.js";
import {
    type DesktopConnection,
    type HostConnection,
    isCurrentConnection,
} from "../../extensions/desktop/connection.js";
import {
    type HostId,
    hostId,
    isThreadId,
    type ThreadId,
} from "../../extensions/desktop/identity.js";
import type { Card } from "../../extensions/service.js";
import { object } from "../../object.js";

type SendCard = Pick<Card, "id" | "accountScope" | "hostId" | "threadId">;
type Target = { card: SendCard; phaseKey?: string; liveTurn?: string };

interface NativeSendPorts {
    target(host: HostId, thread: ThreadId): Target | undefined;
    refresh(): Promise<unknown>;
    changed(): void;
    stopReceipt?(connection: HostConnection, thread: ThreadId, turn: string): void;
}

type Attempt = {
    connection: HostConnection;
    card: SendCard;
    requestId: string;
    clientUserMessageId?: string;
    turnId?: string;
    timer?: ReturnType<typeof setTimeout>;
};

const nativeSendTimeoutMs = 30_000;
const longestNativeSendTimeoutMs = 120_000;

function turnId(value: unknown): string | undefined {
    const id = object<"id">(value)?.id;
    return typeof id === "string" && id.length > 0 ? id : undefined;
}

function packetHost(value: unknown) {
    return typeof value === "string" ? hostId(value) : null;
}

function sendRequest(value: unknown) {
    const request = object<"method" | "id" | "params">(value);
    if (request?.method !== "turn/start" || typeof request.id !== "string") return;
    const params = object<"threadId" | "input" | "toolOutput" | "clientUserMessageId">(
        request.params,
    );
    if (
        !isThreadId(params?.threadId) ||
        !Array.isArray(params.input) ||
        params.input.length === 0 ||
        params.toolOutput != null
    )
        return;
    return {
        id: request.id,
        threadId: params.threadId,
        ...(typeof params.clientUserMessageId === "string" && {
            clientUserMessageId: params.clientUserMessageId,
        }),
    };
}

function sendTimeout(value: unknown) {
    return typeof value === "number" && Number.isFinite(value)
        ? Math.min(longestNativeSendTimeoutMs, Math.max(0, value - Date.now()))
        : nativeSendTimeoutMs;
}

function requestAttempt(attempts: Map<string, Attempt>, id: unknown) {
    return typeof id === "string" ? attempts.get(id) : undefined;
}

function matchingUserTurn(
    params: { item?: unknown; turnId?: unknown },
    clientUserMessageId?: string,
): string | undefined {
    const item = object<"type" | "clientId">(params.item);
    if (
        clientUserMessageId &&
        item?.type === "userMessage" &&
        item.clientId === clientUserMessageId &&
        typeof params.turnId === "string"
    )
        return params.turnId;
    return undefined;
}

export function createNativeSends(
    desktop: Pick<DesktopConnection, "capture" | "assertCurrent">,
    ports: NativeSendPorts,
    signal: AbortSignal,
) {
    const pending = new Map<string, Attempt>();
    const interrupts = new Map<string, Attempt>();
    function interrupt(host: HostId, value: unknown, expiresAt: unknown) {
        const request = object<"method" | "params" | "id">(value);
        if (request?.method !== "turn/interrupt" || typeof request.id !== "string") return;
        const params = object<"threadId" | "turnId">(request.params);
        if (!isThreadId(params?.threadId) || typeof params.turnId !== "string" || !params.turnId)
            return;
        const target = ports.target(host, params.threadId);
        if (!target || target.liveTurn !== params.turnId) return;
        const key = JSON.stringify([host, request.id]);
        if (interrupts.has(key)) return;
        try {
            const connection = desktop.capture(host);
            interrupts.set(key, {
                connection,
                card: target.card,
                requestId: request.id,
                turnId: params.turnId,
                timer: setTimeout(() => interrupts.delete(key), sendTimeout(expiresAt)),
            });
        } catch {
            return;
        }
    }
    function confirmInterrupt(host: HostId, value: unknown) {
        const message = object<"id" | "result" | "error">(value);
        if (typeof message?.id !== "string") return;
        const key = JSON.stringify([host, message.id]);
        const attempt = interrupts.get(key);
        if (!attempt) return;
        interrupts.delete(key);
        clearTimeout(attempt.timer);
        if (
            message.error != null ||
            !object(message.result) ||
            !isCurrentConnection(desktop, attempt.connection)
        )
            return;
        const current = ports.target(host, attempt.card.threadId);
        if (
            current?.card.accountScope !== attempt.card.accountScope ||
            current?.card.id !== attempt.card.id ||
            !attempt.turnId
        )
            return;
        ports.stopReceipt?.(attempt.connection, attempt.card.threadId, attempt.turnId);
        void ports.refresh().catch(() => undefined);
    }
    const requests = new Map<HostId, Map<string, Attempt>>();

    function forget(attempt: Attempt) {
        const hostRequests = requests.get(attempt.connection.hostId);
        hostRequests?.delete(attempt.requestId);
        if (hostRequests?.size === 0) requests.delete(attempt.connection.hostId);
        clearTimeout(attempt.timer);
        if (pending.get(attempt.card.id) !== attempt) return false;
        return pending.delete(attempt.card.id);
    }

    signal.addEventListener("abort", clear, { once: true });

    function current(attempt: Attempt) {
        const { connection, card } = attempt;
        const target = ports.target(connection.hostId, card.threadId);
        return (
            pending.get(card.id) === attempt &&
            target?.card.id === card.id &&
            target.card.accountScope === card.accountScope &&
            !(attempt.turnId && phaseIsFromTurn(target.phaseKey, attempt.turnId)) &&
            isCurrentConnection(desktop, connection)
        );
    }

    function settle(attempt: Attempt) {
        if (forget(attempt)) ports.changed();
    }

    async function reconcile(attempt: Attempt, expire = false) {
        if (!current(attempt)) {
            settle(attempt);
            return;
        }
        try {
            await ports.refresh();
        } finally {
            if (expire || !current(attempt)) settle(attempt);
        }
    }

    function readback(attempt: Attempt, expire = false) {
        void reconcile(attempt, expire).catch(() => undefined);
    }

    function confirm(attempt: Attempt, id: string | undefined) {
        if (!id || attempt.turnId) return;
        attempt.turnId = id;
        readback(attempt);
    }

    function outgoing(value: unknown, trustedButton = false) {
        if (signal.aborted) return;
        const packet = object<"type" | "hostId" | "request" | "expiresAtMs">(value);
        if (packet?.type !== "mcp-request") return;
        const host = packetHost(packet.hostId);
        if (!host) return;
        if (trustedButton) interrupt(host, packet.request, packet.expiresAtMs);
        trackSend(host, packet);
    }
    function trackSend(host: HostId, packet: { request?: unknown; expiresAtMs?: unknown }) {
        const request = sendRequest(packet.request);
        if (!request || requests.get(host)?.has(request.id)) return;
        const target = ports.target(host, request.threadId);
        if (!target) return;
        let connection: HostConnection;
        try {
            connection = desktop.capture(host);
        } catch {
            return;
        }
        const { id, accountScope, hostId: cardHost, threadId } = target.card;
        const previous = pending.get(id);
        if (previous) forget(previous);
        const attempt: Attempt = {
            connection,
            card: { id, accountScope, hostId: cardHost, threadId },
            requestId: request.id,
            ...(request.clientUserMessageId && {
                clientUserMessageId: request.clientUserMessageId,
            }),
        };
        const hostRequests = requests.get(host) ?? new Map<string, Attempt>();
        hostRequests.set(request.id, attempt);
        requests.set(host, hostRequests);
        pending.set(id, attempt);
        attempt.timer = setTimeout(() => readback(attempt, true), sendTimeout(packet.expiresAtMs));
        ports.changed();
    }

    function response(value: unknown, hostRequests: Map<string, Attempt>) {
        const message = object<"id" | "error" | "result">(value);
        const attempt = message && requestAttempt(hostRequests, message.id);
        if (!attempt) return;
        if (!current(attempt) || (message.error != null && !attempt.turnId)) {
            settle(attempt);
            return;
        }
        confirm(attempt, turnId(object<"turn">(message.result)?.turn));
    }

    function notification(method: unknown, value: unknown, hostRequests: Map<string, Attempt>) {
        const params = object<"threadId" | "turn" | "item" | "turnId">(value);
        if (!isThreadId(params?.threadId)) return;
        const attempt = [...hostRequests.values()].find(
            ({ card }) => card.threadId === params.threadId,
        );
        if (!attempt || !current(attempt)) return;
        if (method === "item/started" || method === "item/completed")
            confirm(attempt, matchingUserTurn(params, attempt.clientUserMessageId));
        if (method === "turn/completed" && attempt.turnId && turnId(params.turn) === attempt.turnId)
            readback(attempt);
    }

    function delivery(value: unknown, hostRequests: Map<string, Attempt>) {
        const update = object<"type" | "delivery">(value);
        const info = object<"requestId" | "stage">(update?.delivery);
        const attempt = info && requestAttempt(hostRequests, info.requestId);
        if (!attempt) return;
        if (update?.type === "failed" && info.stage === "not-sent" && !attempt.turnId)
            settle(attempt);
        else if (info.stage === "outcome-unknown") readback(attempt);
    }

    function retire(attempts: Map<string, Attempt>) {
        for (const attempt of attempts.values())
            if (!isCurrentConnection(desktop, attempt.connection)) settle(attempt);
    }

    function receive(value: unknown) {
        if (signal.aborted) return;
        const packet = object<"type" | "hostId" | "method" | "params" | "message" | "update">(
            value,
        );
        const host = packetHost(packet?.hostId);
        if (!packet || !host) return;
        if (packet.type === "mcp-response") confirmInterrupt(host, packet.message);
        const hostRequests = requests.get(host);
        if (!hostRequests) return;
        switch (packet.type) {
            case "codex-app-server-connection-changed":
                retire(hostRequests);
                break;
            case "mcp-response":
                response(packet.message, hostRequests);
                break;
            case "mcp-notification":
                notification(packet.method, packet.params, hostRequests);
                break;
            case "mcp-request-delivery":
                delivery(packet.update, hostRequests);
                break;
        }
    }

    function project<
        Snapshot extends {
            accountScope?: string;
            sessions: { id: string; accountScope?: string }[];
        },
    >(snapshot: Snapshot): Snapshot {
        if (!pending.size) return snapshot;
        const sessions = snapshot.sessions.map((row) => {
            const attempt = pending.get(row.id);
            if (!attempt) return row;
            if (!current(attempt)) {
                forget(attempt);
                return row;
            }
            if (
                row.accountScope !== attempt.card.accountScope ||
                snapshot.accountScope !== attempt.card.accountScope
            )
                return row;
            return {
                ...row,
                state: "in_progress",
                deferReason: null,
                canArchive: false,
                codexStatus: undefined,
                archiveReason: checkingInputReason,
                canDefer: false,
            };
        });
        return { ...snapshot, sessions };
    }

    function clear() {
        for (const attempt of interrupts.values()) clearTimeout(attempt.timer);
        interrupts.clear();
        for (const attempt of pending.values()) forget(attempt);
    }

    return { outgoing, receive, project, clear };
}
