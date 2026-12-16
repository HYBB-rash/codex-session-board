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
    interruptedTurn?: string;
};
interface StopPorts {
    target(host: HostId, thread: ThreadId): Target | undefined;
    accountScope(): string | undefined;
    recheck(host: HostId, thread: ThreadId): Promise<unknown>;
    read(request: WindowStopRead): Promise<unknown>;
    receipt(connection: HostConnection, threadId: ThreadId, turn: string): void;
    reconcile(): Promise<unknown>;
}
type Click = {
    connection: HostConnection;
    scope: string;
    id: string;
    clickedAt: number;
    threadId: ThreadId;
    client: string;
    controller: AbortController;
    expires: number;
};

type Pending = Click & { probe: WindowStopRead };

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
): Click | undefined {
    const connection = desktop.capture(localHostId);
    const client = desktop.windowClient(connection);
    const scope = ports.accountScope();
    if (!client || !scope) return;
    return {
        connection,
        client,
        scope,
        threadId,
        clickedAt,
        id: encodeCardId(localHostId, threadId),
        controller: new AbortController(),
        expires: performance.now() + 5000,
    };
}

function currentTarget(desktop: Desktop, ports: StopPorts, click: Click) {
    if (
        click.controller.signal.aborted ||
        performance.now() > click.expires ||
        desktop.windowClient(click.connection) !== click.client ||
        ports.accountScope() !== click.scope
    )
        return;
    const target = ports.target(localHostId, click.threadId);
    const card = target?.card;
    if (
        card?.id === click.id &&
        card.threadId === click.threadId &&
        card.hostId === localHostId &&
        card.accountScope === click.scope
    )
        return target;
    return undefined;
}

async function identifyTurn(desktop: Desktop, ports: StopPorts, click: Click) {
    const { threadId, clickedAt, client } = click;
    let turnId = currentTarget(desktop, ports, click)?.liveTurn;
    if (!turnId) {
        await ports.recheck(localHostId, threadId);
        const refreshed = currentTarget(desktop, ports, click);
        turnId = refreshed?.liveTurn ?? refreshed?.interruptedTurn;
    }
    if (!isUuid(turnId)) return;
    const probe: WindowStopRead = {
        kind: "read-user-stop",
        clickedAt,
        client,
        hostId: localHostId,
        threadId,
        turnId,
    };
    return observe(desktop, ports, { ...click, probe });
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
    const target = currentTarget(desktop, ports, entry);
    const turn = target?.liveTurn ?? target?.interruptedTurn;
    return target !== undefined && (!turn || turn === entry.probe.turnId);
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
    const pending = new Map<ThreadId, Click>();
    function clear() {
        for (const entry of pending.values()) entry.controller.abort();
        pending.clear();
    }
    signal.addEventListener("abort", clear, { once: true });
    async function check(threadId: ThreadId, clickedAt: number) {
        if (signal.aborted) return;
        let entry: Click | undefined;
        try {
            const previous = pending.get(threadId);
            const next = capture(desktop, ports, threadId, clickedAt);
            if (!next) return;
            if (
                previous?.clickedAt === clickedAt &&
                previous.client === next.client &&
                previous.connection.epoch === next.connection.epoch &&
                previous.scope === next.scope
            )
                return;
            previous?.controller.abort();
            entry = next;
            pending.set(threadId, next);
            await identifyTurn(desktop, ports, next);
        } catch {
            return;
        } finally {
            if (entry && pending.get(threadId) === entry) pending.delete(threadId);
        }
    }
    return { check, clear };
}
