/// <reference lib="dom" />

import type { DesktopConnection, HostConnection } from "../../extensions/desktop/connection.js";
import {
    accountKey,
    encodeCardId,
    type HostId,
    isThreadId,
    isUuid,
    localHostId,
    type ThreadId,
} from "../../extensions/desktop/identity.js";
import { sha256Hex } from "../../extensions/encoding.js";

export type WindowStopRead = {
    kind: "read-user-stop";
    clickedAt: number;
    client: string;
    hostId: HostId;
    threadId: ThreadId;
    turnId: string;
};

type Target = {
    card: { id: string; threadId: ThreadId; hostId: HostId; accountScope?: string };
    liveTurn?: string;
};
interface StopPorts {
    target(host: HostId, thread: ThreadId): Target | undefined;
    read(request: WindowStopRead): Promise<unknown>;
    receipt(connection: HostConnection, threadId: ThreadId, turn: string): void;
    reconcile(): Promise<unknown>;
}
type Pending = {
    connection: HostConnection;
    scope: string;
    id: string;
    probe: WindowStopRead;
    controller: AbortController;
    expires: number;
};

const intervals = [40, 100, 250, 600, 1200, 2400];

export function stopButtonThread(button: HTMLButtonElement) {
    if (
        button.disabled ||
        !/^(?:Stop|Stop response|Interrupt|停止|停止响应|停止回复|停止生成|中断)$/i.test(
            button.getAttribute("aria-label") ?? "",
        )
    )
        return;
    if (
        !button.closest(
            "[data-thread-find-composer] [data-codex-composer-root] [data-composer-trailing-controls]",
        )
    )
        return;
    const timeline = button.closest("[data-app-action-timeline-scroll]");
    if (
        !timeline?.closest('[data-app-shell-active-page="true"]') ||
        timeline.closest('[hidden],[data-app-shell-active-page="false"]') ||
        !button.checkVisibility({ visibilityProperty: true })
    )
        return;
    const markers = timeline.querySelectorAll("[data-above-composer-conversation-id]");
    const id =
        markers.length === 1
            ? markers[0]?.getAttribute("data-above-composer-conversation-id")
            : null;
    return isThreadId(id) ? id : undefined;
}

type Desktop = Pick<DesktopConnection, "capture" | "windowClient" | "context">;

function capture(
    desktop: Desktop,
    ports: StopPorts,
    threadId: ThreadId,
    clickedAt: number,
): Pending | undefined {
    const connection = desktop.capture(localHostId);
    const client = desktop.windowClient(connection);
    const target = ports.target(localHostId, threadId);
    const scope = target?.card.accountScope;
    const turnId = target?.liveTurn;
    if (!client || !scope || !isUuid(turnId) || !target) return;
    if (
        target.card.hostId !== localHostId ||
        target.card.threadId !== threadId ||
        target.card.id !== encodeCardId(localHostId, threadId)
    )
        return;
    return {
        connection,
        scope,
        id: target.card.id,
        probe: { kind: "read-user-stop", clickedAt, client, hostId: localHostId, threadId, turnId },
        controller: new AbortController(),
        expires: performance.now() + 5000,
    };
}

function pause(entry: Pending, delay: number) {
    return new Promise<void>((resolve) => {
        const signal = entry.controller.signal;
        const timer = setTimeout(done, delay);
        function done() {
            signal.removeEventListener("abort", done);
            clearTimeout(timer);
            resolve();
        }
        signal.addEventListener("abort", done, { once: true });
    });
}

function current(desktop: Desktop, ports: StopPorts, entry: Pending) {
    const { hostId, threadId, client, turnId } = entry.probe;
    if (entry.controller.signal.aborted || performance.now() > entry.expires) return false;
    if (desktop.windowClient(entry.connection) !== client) return false;
    const target = ports.target(hostId, threadId);
    return (
        target?.card.id === entry.id &&
        target.card.threadId === threadId &&
        target.card.hostId === hostId &&
        target.card.accountScope === entry.scope &&
        (!target.liveTurn || target.liveTurn === turnId)
    );
}

async function observe(desktop: Desktop, ports: StopPorts, entry: Pending) {
    for (const delay of intervals) {
        if (!current(desktop, ports, entry)) return;
        await pause(entry, delay);
        if (!current(desktop, ports, entry)) return;
        const observed = await ports.read(entry.probe);
        if (observed === "user-stop") return confirm(desktop, ports, entry);
        if (observed !== "running" && observed !== "interrupted") return;
    }
}

async function confirm(desktop: Desktop, ports: StopPorts, entry: Pending) {
    if (!current(desktop, ports, entry)) return;
    const account = await desktop.context();
    if ((await sha256Hex(accountKey(account))) !== entry.scope || !current(desktop, ports, entry))
        return;
    if ((await ports.read(entry.probe)) !== "user-stop" || !current(desktop, ports, entry)) return;
    ports.receipt(entry.connection, entry.probe.threadId, entry.probe.turnId);
    await ports.reconcile();
}

export function createWindowStops(desktop: Desktop, ports: StopPorts, signal: AbortSignal) {
    const pending = new Map<ThreadId, Pending>();
    function clear() {
        for (const entry of pending.values()) entry.controller.abort();
        pending.clear();
    }
    signal.addEventListener("abort", clear, { once: true });
    async function check(threadId: ThreadId, clickedAt: number) {
        if (signal.aborted) return;
        let entry: Pending | undefined;
        try {
            const previous = pending.get(threadId);
            const next = capture(desktop, ports, threadId, clickedAt);
            if (!next) return;
            if (
                previous?.probe.clickedAt === clickedAt &&
                previous.probe.turnId === next.probe.turnId &&
                previous.connection.epoch === next.connection.epoch &&
                previous.scope === next.scope
            )
                return;
            previous?.controller.abort();
            entry = next;
            pending.set(threadId, next);
            await observe(desktop, ports, next);
        } catch {
            return;
        } finally {
            if (entry && pending.get(threadId) === entry) pending.delete(threadId);
        }
    }
    return { check, clear };
}
