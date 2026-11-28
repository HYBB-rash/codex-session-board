import {
    type DesktopConnection,
    type HostConnection,
    isThreadId,
    type SidebarContext,
    type SideChatLink,
    type Thread,
    type ThreadId,
} from "./desktop/connection.js";

export type SideChatState = "running" | "waitingApproval" | "waitingInput";

interface SideChatItem {
    threadId: ThreadId;
    title: string;
    state: SideChatState;
}

export interface SideChatActivity {
    items: readonly SideChatItem[];
}

export interface SideChatObservation extends SideChatActivity {
    coverage: "confirmed" | "pending";
}

const pendingReason = "侧边会话状态待确认";
const pendingRelation = "有侧边会话的归属待确认";
const staleReason = "侧边会话读数已过期";
const requestTime = 3000;
export const freshTime = 12000;
const concurrentReads = 4;

export const emptySideChatActivity: SideChatActivity = { items: [] };
export const pendingSideChatObservation: SideChatObservation = {
    ...emptySideChatActivity,
    coverage: "pending",
};
export const archiveUnavailableReason = "暂时无法归档，请稍后重试";

const priorities: Record<SideChatState, number> = {
    waitingApproval: 0,
    waitingInput: 1,
    running: 2,
};

const archiveReasons: Record<SideChatState, string> = {
    waitingApproval: "侧边会话正在等待批准",
    waitingInput: "侧边会话正在等待输入",
    running: "侧边会话正在执行",
};

export function sideChatArchiveReason(activity: SideChatObservation): string | undefined {
    const item = activity.items[0];
    return item
        ? archiveReasons[item.state]
        : activity.coverage === "pending"
          ? archiveUnavailableReason
          : undefined;
}

export interface ScanContext {
    identity: SidebarContext;
    roots: ReadonlySet<ThreadId>;
    maxPages: number;
}

interface Fact {
    root: ThreadId | null | undefined;
    item?: SideChatItem;
    error?: string;
    at: number;
}

export interface Scan {
    facts: Map<ThreadId, Fact>;
    parents: Map<ThreadId, ReadonlySet<ThreadId>>;
    completeAt: number | null;
    directoryError?: string | undefined;
}

type ThreadRead = { thread: Thread; at: number } | { error: string; at: number };
type ReadThread = (id: ThreadId) => Promise<ThreadRead>;

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function requestBudget(deadline: number): number {
    const remaining = Math.floor(deadline - performance.now());
    if (remaining < 1) throw new Error("侧边会话读取超时");
    return Math.min(remaining, requestTime);
}

async function readDirectory(
    desktop: DesktopConnection,
    connection: HostConnection,
    settings: ScanContext,
    deadline: number,
) {
    const cursors = new Set<string>();
    const ids = new Set<ThreadId>();
    let cursor: string | null = null;
    try {
        for (let page = 0; page < settings.maxPages; page++) {
            const result = await desktop.loaded(connection, cursor, 100, requestBudget(deadline));
            for (const id of result.data) ids.add(id);
            cursor = result.nextCursor;
            if (cursor === null) return { ids };
            if (cursors.has(cursor)) throw new Error("已加载会话目录返回了重复的分页游标");
            cursors.add(cursor);
        }
        throw new Error("已加载会话目录达到分页上限");
    } catch (error) {
        return { ids, error: errorText(error) };
    }
}

function threadReader(
    desktop: DesktopConnection,
    connection: HostConnection,
    deadline: number,
): ReadThread {
    const reads = new Map<ThreadId, Promise<ThreadRead>>();
    async function read(id: ThreadId): Promise<ThreadRead> {
        try {
            const thread = await desktop.read(connection, id, false, requestBudget(deadline));
            return { thread, at: performance.now() };
        } catch (error) {
            return { error: errorText(error), at: performance.now() };
        }
    }
    return (id) => {
        const existing = reads.get(id);
        if (existing) return existing;
        const result = read(id);
        reads.set(id, result);
        return result;
    };
}

function mergeLinks(
    previous: ReadonlyMap<ThreadId, ReadonlySet<ThreadId>>,
    links: readonly SideChatLink[],
): Map<ThreadId, ReadonlySet<ThreadId>> {
    const parents = new Map<ThreadId, Set<ThreadId>>();
    for (const { parentThreadId, childThreadId } of links) {
        const values = parents.get(childThreadId) ?? new Set<ThreadId>();
        values.add(parentThreadId);
        parents.set(childThreadId, values);
    }
    return new Map([...previous, ...parents]);
}

async function readLinks(
    desktop: DesktopConnection,
    connection: HostConnection,
    settings: ScanContext,
    deadline: number,
) {
    try {
        const result = await desktop.sideChatLinks(
            connection,
            settings.identity,
            requestBudget(deadline),
        );
        return result.kind === "available"
            ? { links: result.links, error: undefined }
            : { links: [], error: result.reason };
    } catch (error) {
        return { links: [], error: errorText(error) };
    }
}

function isAgent(thread: Thread) {
    return (
        thread.parentThreadId != null ||
        (typeof thread.source === "object" && thread.source !== null && "subAgent" in thread.source)
    );
}

function readState(status: Thread["status"] | undefined): SideChatState | null | undefined {
    if (!status) return undefined;
    if (["idle", "notLoaded", "systemError"].includes(status.type)) return null;
    if (status.type !== "active" || !Array.isArray(status.activeFlags)) return undefined;
    const flags = status.activeFlags;
    if (flags.some((flag) => flag !== "waitingOnApproval" && flag !== "waitingOnUserInput"))
        return undefined;
    if (flags.includes("waitingOnApproval")) return "waitingApproval";
    if (flags.includes("waitingOnUserInput")) return "waitingInput";
    return "running";
}

function parentOf(
    id: ThreadId,
    thread: Thread | undefined,
    parents: Scan["parents"],
): ThreadId | null | undefined {
    const native = parents.get(id);
    if (native && native.size > 1) return undefined;
    const [registered] = native ?? [];
    const attached = thread?.attachedToThreadId;
    if (registered && attached && registered !== attached) return undefined;
    if (thread?.ephemeral === true || !thread) return registered;
    if (registered && attached === null) return undefined;
    if (thread.ephemeral !== false) return undefined;
    return isThreadId(attached) || attached === null ? attached : undefined;
}

async function resolveRoot(
    id: ThreadId,
    thread: Thread | undefined,
    roots: ReadonlySet<ThreadId>,
    parents: Scan["parents"],
    read: ReadThread,
): Promise<ThreadId | undefined> {
    const path = new Set([id]);
    let parent = parentOf(id, thread, parents);
    while (parent && !path.has(parent)) {
        if (roots.has(parent)) return parent;
        path.add(parent);
        const entry = await read(parent);
        if ("thread" in entry && isAgent(entry.thread)) return undefined;
        parent = parentOf(parent, "thread" in entry ? entry.thread : undefined, parents);
    }
    return undefined;
}

async function readFact(
    id: ThreadId,
    settings: ScanContext,
    parents: Scan["parents"],
    previous: Fact | undefined,
    read: ReadThread,
    relationError: string | undefined,
): Promise<Fact> {
    const result = await read(id);
    if ("error" in result) {
        const saved = previous?.root;
        const known = saved && settings.roots.has(saved) && !parents.has(id) ? saved : undefined;
        const root = await resolveRoot(id, undefined, settings.roots, parents, read);
        return { ...result, root: root ?? known };
    }
    const { thread, at } = result;
    if (isAgent(thread)) return { at, root: null };
    const state = readState(thread.status);
    const parent = parentOf(id, thread, parents);
    if (parent === null) return { at, root: null };
    const root = await resolveRoot(id, thread, settings.roots, parents, read);
    if (state === null) return { root, at };
    if (state === undefined) return { root, at, error: pendingReason };
    if (!root)
        return {
            at,
            root,
            error: thread.ephemeral && relationError ? relationError : pendingRelation,
        };
    return {
        at,
        root,
        item: { threadId: id, title: thread.name?.trim() || "未命名侧边会话", state },
    };
}

async function readFacts(
    ids: Iterable<ThreadId>,
    settings: ScanContext,
    parents: Scan["parents"],
    previous: Scan["facts"],
    read: ReadThread,
    relationError: string | undefined,
) {
    const queue = [...ids]
        .filter((id) => !settings.roots.has(id))
        .sort()
        .entries();
    const facts = new Map<ThreadId, Fact>();
    async function worker() {
        for (const [, id] of queue)
            facts.set(
                id,
                await readFact(id, settings, parents, previous.get(id), read, relationError),
            );
    }
    await Promise.all(Array.from({ length: concurrentReads }, worker));
    return facts;
}

export function coverageError(scan: Scan, at: number, root?: ThreadId): string | undefined {
    if (scan.directoryError) return scan.directoryError;
    if (scan.completeAt === null) return pendingReason;
    if (at - scan.completeAt >= freshTime) return staleReason;
    for (const fact of scan.facts.values()) {
        if (
            fact.root === null ||
            (root !== undefined && fact.root !== undefined && fact.root !== root)
        )
            continue;
        if (fact.error) return fact.error;
        if (at - fact.at >= freshTime) return staleReason;
    }
    return undefined;
}

export function activity(scan: Scan, root: ThreadId): SideChatObservation {
    const now = performance.now();
    const items = [...scan.facts.values()]
        .flatMap((fact) =>
            fact.root === root && fact.item && !fact.error && now - fact.at < freshTime
                ? [fact.item]
                : [],
        )
        .sort(
            (left, right) =>
                priorities[left.state] - priorities[right.state] ||
                left.threadId.localeCompare(right.threadId),
        );
    return { coverage: coverageError(scan, now, root) ? "pending" : "confirmed", items };
}

export async function collect(
    desktop: DesktopConnection,
    connection: HostConnection,
    scan: Scan,
    settings: ScanContext,
    deadline: number,
    ids?: ReadonlySet<ThreadId>,
): Promise<Scan> {
    const links = readLinks(desktop, connection, settings, deadline);
    const directory = ids
        ? { ids, error: scan.directoryError }
        : await readDirectory(desktop, connection, settings, deadline);
    const native = await links;
    const parents = mergeLinks(scan.parents, native.links);
    const read = threadReader(desktop, connection, deadline);
    const observed = await readFacts(
        directory.ids,
        settings,
        parents,
        scan.facts,
        read,
        native.error,
    );
    const facts = ids || directory.error ? new Map([...scan.facts, ...observed]) : observed;
    for (const id of settings.roots) facts.delete(id);
    const complete = !ids && !directory.error;
    if (complete) {
        for (const id of parents.keys()) {
            if (!directory.ids.has(id)) parents.delete(id);
        }
    }
    return {
        parents,
        facts,
        completeAt: complete ? performance.now() : scan.completeAt,
        directoryError: directory.error,
    };
}
