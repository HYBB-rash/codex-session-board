import { errorText } from "../error-text.js";
import { missingSideChatTitle, sideChatIssue } from "../i18n/wire/sideChat.js";
import {
    cursorPages,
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
    titleMissing?: true;
    state: SideChatState;
}

export interface SideChatActivity {
    items: readonly SideChatItem[];
}

const requestTime = 3000;
export const freshTime = 12000;
const concurrentReads = 4;

export const emptySideChatActivity: SideChatActivity = { items: [] };

const priorities: Record<SideChatState, number> = {
    waitingApproval: 0,
    waitingInput: 1,
    running: 2,
};

export interface ScanContext {
    identity: SidebarContext;
    roots: ReadonlySet<ThreadId>;
    maxPages: number;
}

interface Fact {
    root: ThreadId | null | undefined;
    item?: SideChatItem;
    superseded?: true;
    error?: string;
    at: number;
}

export interface Scan {
    facts: Map<ThreadId, Fact>;
    parents: Map<ThreadId, ThreadId | null>;
    completeAt: number | null;
    directoryError?: string | undefined;
}

type ThreadRead = { thread: Thread; at: number } | { error: string; at: number };
type ReadThread = (id: ThreadId) => Promise<ThreadRead>;

function requestBudget(deadline: number): number {
    const remaining = Math.floor(deadline - performance.now());
    if (remaining < 1) throw new Error(sideChatIssue.readTimeout);
    return Math.min(remaining, requestTime);
}

async function readDirectory(
    desktop: DesktopConnection,
    connection: HostConnection,
    settings: ScanContext,
    deadline: number,
) {
    const ids = new Set<ThreadId>();
    try {
        const pages = cursorPages(
            (cursor) => desktop.loaded(connection, cursor, 100, requestBudget(deadline)),
            sideChatIssue.cursor,
            { pages: () => settings.maxPages, exhausted: () => sideChatIssue.pageLimit },
        );
        for await (const { data } of pages) for (const id of data) ids.add(id);
        return { ids };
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

function mergeLinks(previous: Scan["parents"], links: readonly SideChatLink[]): Scan["parents"] {
    const parents: Scan["parents"] = new Map();
    for (const { parentThreadId, childThreadId } of links) {
        const existing = parents.get(childThreadId);
        if (existing !== parentThreadId)
            parents.set(childThreadId, existing === undefined ? parentThreadId : null);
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
    const registered = parents.get(id);
    if (registered === null) return undefined;
    const attached = thread?.attachedToThreadId;
    if (registered && attached && registered !== attached) return undefined;
    if (thread?.ephemeral === true || !thread) return registered;
    if (registered && attached === null) return undefined;
    if (thread.ephemeral !== false) return undefined;
    return isThreadId(attached) || attached === null ? attached : undefined;
}

async function resolveRoot(
    id: ThreadId,
    parent: ThreadId | null | undefined,
    roots: ReadonlySet<ThreadId>,
    parents: Scan["parents"],
    read: ReadThread,
): Promise<ThreadId | undefined> {
    const path = new Set([id]);
    while (parent && !path.has(parent)) {
        if (roots.has(parent)) return parent;
        path.add(parent);
        const entry = await read(parent);
        if ("thread" in entry && isAgent(entry.thread)) return undefined;
        parent = parentOf(parent, "thread" in entry ? entry.thread : undefined, parents);
    }
    return undefined;
}

function observedStatus(
    id: ThreadId,
    thread: Thread,
    state: SideChatState | null | undefined,
    root: ThreadId | undefined,
    relationError: string | undefined,
): Pick<Fact, "item" | "error"> {
    if (state === null) return {};
    if (state === undefined) return { error: sideChatIssue.status };
    if (!root)
        return {
            error: thread.ephemeral && relationError ? relationError : sideChatIssue.relation,
        };
    const title = thread.name?.trim();
    return {
        item: {
            threadId: id,
            title: title || missingSideChatTitle,
            ...(!title && { titleMissing: true as const }),
            state,
        },
    };
}

async function readFacts(
    ids: Iterable<ThreadId>,
    roots: ReadonlySet<ThreadId>,
    parents: Scan["parents"],
    previous: Scan["facts"],
    read: ReadThread,
    relationError: string | undefined,
) {
    const queuedIds = [...ids].filter((id) => !roots.has(id));
    const queue = queuedIds.sort().values();
    const facts = new Map<ThreadId, Fact>();
    async function readFact(id: ThreadId): Promise<Fact> {
        const saved = previous.get(id)?.root;
        const result = await read(id);
        const { at } = result;
        const thread = "thread" in result ? result.thread : undefined;
        if (thread && isAgent(thread)) return { at, root: null };
        const state = readState(thread?.status);
        const parent = parentOf(id, thread, parents);
        if (parent === null) return { at, root: null };
        const root = await resolveRoot(id, parent, roots, parents, read);
        if ("error" in result) {
            const known = saved && roots.has(saved) && !parents.has(id) ? saved : undefined;
            return { ...result, root: root ?? known };
        }
        return { root, at, ...observedStatus(id, result.thread, state, root, relationError) };
    }

    async function worker() {
        for (const id of queue) facts.set(id, await readFact(id));
    }
    await Promise.all(Array.from({ length: concurrentReads }, worker));
    return facts;
}

export function coverageError(scan: Scan, at: number): string | undefined {
    if (scan.directoryError) return scan.directoryError;
    if (scan.completeAt === null) return sideChatIssue.status;
    if (at - scan.completeAt >= freshTime) return sideChatIssue.stale;
    for (const fact of scan.facts.values()) {
        if (fact.root === null) continue;
        if (fact.error) return fact.error;
        if (at - fact.at >= freshTime) return sideChatIssue.stale;
    }
    return undefined;
}

export function activity(scan: Scan, root: ThreadId): SideChatActivity {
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
    return { items };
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
        settings.roots,
        parents,
        scan.facts,
        read,
        native.error,
    );
    const complete = !ids && !directory.error;
    const facts = complete ? observed : new Map([...scan.facts, ...observed]);
    for (const id of settings.roots) facts.delete(id);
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
