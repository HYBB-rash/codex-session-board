import { serviceHostIssue } from "../i18n/wire/serviceHost.js";
import { sideChatIssue } from "../i18n/wire/sideChat.js";
import { serialQueue, withTimeout } from "../runtime/requests.js";
import {
    type DesktopConnection,
    type HostConnection,
    type HostId,
    isCurrentConnection,
    type SidebarContext,
    type ThreadId,
} from "./desktop/connection.js";
import {
    activity,
    collect,
    coverageError,
    emptySideChatActivity,
    freshTime,
    type Scan,
    type ScanContext,
    type SideChatActivity,
} from "./side-chat-scan.js";

export {
    emptySideChatActivity,
    type SideChatActivity,
    type SideChatState,
} from "./side-chat-scan.js";

const scanTime = 6000;
const identityTime = 100;
const noticeDelay = 150;

type Timer = ReturnType<typeof setTimeout> | undefined;

interface Collector {
    connection: HostConnection;
    scan: Scan;
    notifiedDuringScan: Set<ThreadId>;
    dirty: Set<ThreadId>;
    timer: Timer;
    expiry: Timer;
    loggedCoverageError: string | null | undefined;
    enqueue: ReturnType<typeof serialQueue>;
}

function newCollector(connection: HostConnection): Collector {
    return {
        connection,
        scan: { facts: new Map(), parents: new Map(), completeAt: null },
        notifiedDuringScan: new Set(),
        dirty: new Set(),
        timer: undefined,
        expiry: undefined,
        loggedCoverageError: null,
        enqueue: serialQueue(),
    };
}

function keepPending(entry: Collector, result: Scan) {
    for (const id of entry.notifiedDuringScan) {
        const previous = entry.scan.facts.get(id);
        if (!previous?.superseded) continue;
        result.facts.set(id, previous);
        const parents = entry.scan.parents.get(id);
        if (parents !== undefined && !result.parents.has(id)) result.parents.set(id, parents);
    }
}

function stop(entry: Collector) {
    clearTimeout(entry.timer);
    clearTimeout(entry.expiry);
}

function scheduleExpiry(entry: Collector, publish: () => void) {
    clearTimeout(entry.expiry);
    const now = performance.now();
    let next = Infinity;
    const timestamps = [
        entry.scan.completeAt,
        ...Array.from(entry.scan.facts.values(), ({ at }) => at),
    ];
    for (const at of timestamps) {
        if (at !== null && at + freshTime > now) next = Math.min(next, at + freshTime);
    }
    if (next === Infinity) return;
    entry.expiry = setTimeout(
        () => {
            scheduleExpiry(entry, publish);
            publish();
        },
        Math.max(1, Math.ceil(next - now)),
    );
    entry.expiry.unref?.();
}

async function verifyIdentity(
    desktop: DesktopConnection,
    expected: SidebarContext,
    deadline: number,
) {
    try {
        return await withTimeout(
            desktop
                .context()
                .then(({ accountId, userId }) =>
                    accountId === expected.accountId && userId === expected.userId
                        ? ("confirmed" as const)
                        : ("changed" as const),
                ),
            Math.max(0, deadline - performance.now()),
            sideChatIssue.accountTimeout,
        );
    } catch {
        return "unavailable" as const;
    }
}

export function createSideChatObserver(
    desktop: DesktopConnection,
    context: (host: HostId) => ScanContext | undefined,
    publish: () => void,
    report: (detail: Record<string, unknown>) => void,
) {
    const hosts = new Map<HostId, Collector>();

    function clear() {
        for (const entry of hosts.values()) stop(entry);
        hosts.clear();
    }

    function reportCoverage(entry: Collector, error: string | undefined) {
        if (entry.loggedCoverageError === error) return;
        entry.loggedCoverageError = error;
        report({
            hostId: entry.connection.hostId,
            epoch: entry.connection.epoch,
            coverage: error === undefined ? "confirmed" : "pending",
            ...(error !== undefined && { error }),
        });
    }

    function publishScan(entry: Collector) {
        reportCoverage(entry, coverageError(entry.scan, performance.now()));
        publish();
    }

    function disconnect(host: HostId, reason: string = sideChatIssue.disconnected) {
        const entry = hosts.get(host);
        if (!entry) return false;
        stop(entry);
        hosts.delete(host);
        reportCoverage(entry, reason);
        publish();
        return true;
    }

    function current(connection: HostConnection): Collector {
        desktop.assertCurrent(connection);
        const existing = hosts.get(connection.hostId);
        if (existing?.connection.epoch === connection.epoch) return existing;
        if (existing) stop(existing);
        const entry = newCollector(connection);
        hosts.set(connection.hostId, entry);
        return entry;
    }

    function get(host: HostId): Collector | undefined {
        const entry = hosts.get(host);
        return isCurrentConnection(desktop, entry?.connection) ? entry : undefined;
    }

    function isCurrent(entry: Collector) {
        return get(entry.connection.hostId) === entry;
    }

    async function observe(entry: Collector, deadline: number, ids?: ReadonlySet<ThreadId>) {
        const { connection, scan } = entry;
        entry.notifiedDuringScan.clear();
        const settings = context(connection.hostId);
        if (!settings || !isCurrent(entry) || performance.now() >= deadline) return;
        const result = await collect(
            desktop,
            connection,
            scan,
            settings,
            deadline - identityTime,
            ids,
        );
        const identity = await verifyIdentity(desktop, settings.identity, deadline);
        if (!isCurrent(entry)) return;
        if (identity !== "confirmed") {
            if (identity === "changed") {
                reportCoverage(entry, serviceHostIssue.account);
                clear();
                publish();
            } else {
                disconnect(connection.hostId, sideChatIssue.accountUnavailable);
            }
            return;
        }
        keepPending(entry, result);
        entry.scan = result;
        scheduleExpiry(entry, () => publishScan(entry));
        publishScan(entry);
    }

    function refresh(connection: HostConnection) {
        const entry = current(connection);
        return entry.enqueue(() => observe(entry, performance.now() + scanTime));
    }

    function schedule(entry: Collector) {
        entry.timer ??= setTimeout(() => {
            void entry.enqueue(async () => {
                entry.timer = undefined;
                const ids = entry.dirty;
                entry.dirty = new Set();
                await observe(entry, performance.now() + scanTime, ids);
            });
        }, noticeDelay);
    }

    function notice(connection: HostConnection, id: ThreadId) {
        const settings = context(connection.hostId);
        if (!settings || settings.roots.has(id)) return;
        const entry = current(connection);
        entry.notifiedDuringScan.add(id);
        entry.scan.facts.set(id, {
            root: entry.scan.facts.get(id)?.root,
            at: performance.now(),
            error: sideChatIssue.updated,
            superseded: true,
        });
        entry.dirty.add(id);
        schedule(entry);
        publish();
    }

    return {
        refresh,
        notice,
        disconnect,
        clear,
        activity(host: HostId, root: ThreadId): SideChatActivity {
            const entry = get(host);
            return entry ? activity(entry.scan, root) : emptySideChatActivity;
        },
    };
}
