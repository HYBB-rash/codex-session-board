import {
    type DesktopConnection,
    encodeCardId,
    type HostConnection,
    type Thread,
    type ThreadId,
} from "./desktop/connection.js";
import { createReplyTimeRead } from "./reply-time.js";

const leaseMs = 45000;
const recheckMs = 10000;
const retryMs = 3500;

interface Entry {
    epoch: HostConnection["epoch"];
    due: number;
    pending: boolean;
    time: number | null | undefined;
    read: ReturnType<typeof createReplyTimeRead>;
}

export function createReplySort(
    desktop: Pick<DesktopConnection, "turns" | "assertCurrent">,
    now = Date.now,
) {
    const entries = new Map<string, Entry>();
    const leases = new Map<string, { expires: number; ids: string[] }>();

    function scope(client: string, ids: string[]) {
        if (ids.length) leases.set(client, { expires: now() + leaseMs, ids });
        else leases.delete(client);
    }

    function wanted() {
        const ids = new Set<string>();
        for (const [client, lease] of leases) {
            if (lease.expires <= now()) leases.delete(client);
            else for (const id of lease.ids) ids.add(id);
        }
        return ids;
    }

    function invalidate(connection: HostConnection, thread: ThreadId) {
        const id = encodeCardId(connection.hostId, thread);
        const previous = entries.get(id);
        if (previous) entries.set(id, renewed(connection, previous));
    }

    function jobs(connection: HostConnection, threads: Iterable<Thread>) {
        const needed = wanted();
        const pending: { id: string; thread: ThreadId; entry: Entry }[] = [];
        for (const thread of threads) {
            const id = encodeCardId(connection.hostId, thread.id);
            if (!needed.has(id)) continue;
            const previous = entries.get(id);
            const entry =
                previous?.epoch === connection.epoch ? previous : renewed(connection, previous);
            entries.set(id, entry);
            if (entry.due <= now()) pending.push({ id, thread: thread.id, entry });
        }
        return pending.sort(
            (left, right) =>
                Number(right.entry.pending) - Number(left.entry.pending) ||
                left.entry.due - right.entry.due,
        );
    }

    async function refresh(
        connection: HostConnection,
        threads: Iterable<Thread>,
        budget: () => number | undefined,
    ) {
        let maintenance = 0;
        for (const { id, thread, entry } of jobs(connection, threads)) {
            let requests = 0;
            try {
                const result = await entry.read((view, cursor) => {
                    if (requests >= 3 || (!entry.pending && maintenance >= 3)) return undefined;
                    const timeout = budget();
                    if (timeout === undefined) return undefined;
                    desktop.assertCurrent(connection);
                    requests++;
                    if (!entry.pending) maintenance++;
                    return desktop.turns(connection, thread, view, cursor, timeout);
                });
                if (!requests) break;
                desktop.assertCurrent(connection);
                if (entries.get(id) === entry) settle(entry, result, now());
            } catch {
                if (entries.get(id) === entry) {
                    entry.read = createReplyTimeRead();
                    entry.due = now() + retryMs;
                }
            }
        }
    }

    return { scope, invalidate, refresh, time: (id: string) => entries.get(id)?.time };
}

function renewed(connection: HostConnection, previous?: Entry): Entry {
    return {
        epoch: connection.epoch,
        due: Number.NEGATIVE_INFINITY,
        pending: true,
        time: previous?.time,
        read: createReplyTimeRead(),
    };
}

function settle(
    entry: Entry,
    result: Awaited<ReturnType<ReturnType<typeof createReplyTimeRead>>>,
    now: number,
) {
    entry.due = now;
    if ("time" in result) {
        entry.pending = false;
        entry.due += recheckMs;
        entry.time = result.time;
        entry.read = createReplyTimeRead();
    }
}
