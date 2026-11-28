import type {
    DesktopConnection,
    HostConnection,
    HostId,
    SidebarContext,
    ThreadId,
} from "./desktop/connection.js";
import {
    activity,
    archiveUnavailableReason,
    collect,
    coverageError,
    freshTime,
    pendingSideChatObservation,
    type Scan,
    type ScanContext,
    type SideChatObservation,
    sideChatArchiveReason,
} from "./side-chat-scan.js";

export {
    emptySideChatActivity,
    pendingSideChatObservation,
    type SideChatActivity,
    type SideChatObservation,
    type SideChatState,
    sideChatArchiveReason,
} from "./side-chat-scan.js";

const supersededReason = "侧边会话状态已更新";
const scanTime = 6000;
const identityTime = 100;
const noticeDelay = 150;

type Timer = ReturnType<typeof setTimeout> | undefined;

interface Collector {
    connection: HostConnection;
    scan: Scan;
    revision: number;
    versions: Map<ThreadId, number>;
    dirty: Set<ThreadId>;
    timer: Timer;
    expiry: Timer;
    loggedCoverageError: string | null | undefined;
    tail: Promise<unknown>;
}

function newCollector(connection: HostConnection): Collector {
    return {
        connection,
        scan: { facts: new Map(), parents: new Map(), completeAt: null },
        revision: 0,
        versions: new Map(),
        dirty: new Set(),
        timer: undefined,
        expiry: undefined,
        loggedCoverageError: null,
        tail: Promise.resolve(),
    };
}

function queueJob<Result>(entry: Collector, run: () => Promise<Result>) {
    const job = entry.tail.then(run);
    entry.tail = job.catch(() => undefined);
    return job;
}

function keepPending(entry: Collector, revision: number, result: Scan) {
    for (const [id, version] of entry.versions) {
        if (version <= revision) continue;
        const previous = entry.scan.facts.get(id);
        if (previous?.error !== supersededReason) continue;
        result.facts.set(id, previous);
        const parents = entry.scan.parents.get(id);
        if (parents && !result.parents.has(id)) result.parents.set(id, parents);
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
    let timer: Timer;
    try {
        return await Promise.race([
            desktop
                .context()
                .then(({ accountId, userId }) =>
                    accountId === expected.accountId && userId === expected.userId
                        ? ("confirmed" as const)
                        : ("changed" as const),
                ),
            new Promise<"unavailable">((resolve) => {
                timer = setTimeout(
                    () => resolve("unavailable"),
                    Math.max(0, deadline - performance.now()),
                );
            }),
        ]);
    } catch {
        return "unavailable" as const;
    } finally {
        clearTimeout(timer);
    }
}

function relevantNotice(
    entry: Collector,
    id: ThreadId,
    roots: ReadonlySet<ThreadId>,
    root: ThreadId,
) {
    if (roots.has(id)) return id === root;
    const owner = entry.scan.facts.get(id)?.root;
    return owner === undefined || owner === root;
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

    function disconnect(host: HostId, reason = "Codex 连接已断开") {
        const entry = hosts.get(host);
        if (!entry) return;
        stop(entry);
        hosts.delete(host);
        reportCoverage(entry, reason);
        publish();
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
        if (!entry) return undefined;
        try {
            desktop.assertCurrent(entry.connection);
            return entry;
        } catch {
            return undefined;
        }
    }

    function isCurrent(entry: Collector) {
        return get(entry.connection.hostId) === entry;
    }

    async function observe(entry: Collector, deadline: number, ids?: ReadonlySet<ThreadId>) {
        const { connection, scan, revision } = entry;
        const settings = context(connection.hostId);
        if (!settings || !isCurrent(entry) || performance.now() >= deadline) return undefined;
        const result = await collect(
            desktop,
            connection,
            scan,
            settings,
            deadline - identityTime,
            ids,
        );
        const identity = await verifyIdentity(desktop, settings.identity, deadline);
        if (!isCurrent(entry)) return undefined;
        if (identity !== "confirmed") {
            if (identity === "changed") {
                reportCoverage(entry, "Codex 账号已变更");
                clear();
                publish();
            } else {
                disconnect(connection.hostId, "无法核对 Codex 账号");
            }
            return undefined;
        }
        keepPending(entry, revision, result);
        entry.scan = result;
        scheduleExpiry(entry, () => publishScan(entry));
        publishScan(entry);
        return result;
    }

    function refresh(connection: HostConnection) {
        const entry = current(connection);
        return queueJob(entry, () => observe(entry, performance.now() + scanTime));
    }

    function schedule(entry: Collector) {
        entry.timer ??= setTimeout(() => {
            void queueJob(entry, async () => {
                entry.timer = undefined;
                const ids = entry.dirty;
                entry.dirty = new Set();
                await observe(entry, performance.now() + scanTime, ids);
            });
        }, noticeDelay);
    }

    function notice(connection: HostConnection, id: ThreadId) {
        const settings = context(connection.hostId);
        if (!settings) return;
        const entry = current(connection);
        entry.versions.set(id, ++entry.revision);
        if (settings.roots.has(id)) return;
        entry.scan.facts.set(id, {
            root: entry.scan.facts.get(id)?.root,
            at: performance.now(),
            error: supersededReason,
        });
        entry.dirty.add(id);
        schedule(entry);
        publish();
    }

    async function beforeArchive(connection: HostConnection, root: ThreadId) {
        const settings = context(connection.hostId);
        if (!settings) return { error: archiveUnavailableReason };
        const entry = current(connection);
        const deadline = performance.now() + scanTime;
        const revision = entry.revision;
        const result = await queueJob(entry, () => observe(entry, deadline));
        if (!result || performance.now() >= deadline) return { error: archiveUnavailableReason };
        const error = sideChatArchiveReason(activity(result, root));
        if (error !== undefined) return { error };
        return {
            changed: () =>
                !isCurrent(entry) ||
                sideChatArchiveReason(activity(entry.scan, root)) !== undefined ||
                [...entry.versions].some(
                    ([id, version]) =>
                        version > revision && relevantNotice(entry, id, settings.roots, root),
                ),
        };
    }

    return {
        refresh,
        notice,
        disconnect,
        clear,
        activity(host: HostId, root: ThreadId): SideChatObservation {
            const entry = get(host);
            return entry ? activity(entry.scan, root) : pendingSideChatObservation;
        },
        beforeArchive,
    };
}
