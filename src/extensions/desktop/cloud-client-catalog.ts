import { cloudCatalogCounts, cloudIssue } from "../../i18n/wire/cloud.js";
import { object, sameJsonValue } from "../../object.js";
import { type CloudConversation, cloudConversation, isCloudProjectId } from "../cloud-directory.js";
import { type DesktopAccount, isThreadId, type ThreadId } from "./identity.js";

export interface ClientCatalog {
    readStatus(): Promise<unknown>;
    readPage(input: {
        hostId: string;
        sortKey: "updated_at";
        limit: number;
        sourceHistory: false;
        cursor?: string;
    }): Promise<unknown>;
}

export interface QueryClient {
    getQueryCache(): { getAll(): unknown[]; subscribe?: unknown };
}

function statusFor(value: unknown, hostId: string) {
    const hosts = object<"hosts">(value)?.hosts;
    if (!Array.isArray(hosts)) throw new Error(cloudIssue.catalogUnavailable);
    const matches = hosts.filter((host) => host?.hostId === hostId);
    if (!matches.length) return;
    const { revision, isComplete } = matches[0];
    if (matches.length !== 1 || !Number.isSafeInteger(revision) || typeof isComplete !== "boolean")
        throw new Error(cloudIssue.catalogVersion);
    return { revision: Number(revision), catalogComplete: isComplete };
}

export interface ClientEntry {
    threadId: ThreadId;
    displayTitle?: unknown;
    conversationOrigin?: unknown;
    projectId?: unknown;
    asyncStatus?: unknown;
    sourceCreatedAt?: unknown;
    sourceUpdatedAt?: unknown;
}

interface ClientRows {
    rows: Map<ThreadId, CloudConversation>;
    conflicts: Set<ThreadId>;
}

function matchingSummary(previous: CloudConversation, row: CloudConversation) {
    if (row.titleMissing === previous.titleMissing)
        return sameJsonValue(previous, row) ? previous : undefined;
    const named = row.titleMissing ? previous : row;
    const { titleMissing: _placeholder, ...facts } = row.titleMissing ? row : previous;
    return sameJsonValue(named, facts) ? named : undefined;
}

export function addClientRow({ rows, conflicts }: ClientRows, row: CloudConversation) {
    const { id } = row;
    const previous = rows.get(id);
    if (!previous) {
        if (!conflicts.has(id)) rows.set(id, row);
        return;
    }
    if (previous.origin !== row.origin) {
        conflicts.add(id);
        rows.delete(id);
    } else if (previous.archived !== row.archived) conflicts.add(id);
    else if ((row.updatedAt ?? 0) > (previous.updatedAt ?? 0)) rows.set(id, row);
    else if (row.updatedAt === previous.updatedAt) {
        const matching = matchingSummary(previous, row);
        if (matching) rows.set(id, matching);
        else conflicts.add(id);
    }
}

export function validCloudOrigin(value: unknown): value is CloudConversation["origin"] {
    return value === "tpp";
}

function collectEntries(hostId: string) {
    const result: ClientRows = { rows: new Map(), conflicts: new Set() };
    const selected = new Map<ThreadId, ClientEntry>();
    let invalid = 0;
    function add(value: unknown) {
        const raw = object(value) ?? {};
        const {
            hostId: host,
            sourceKind,
            threadId,
            conversationOrigin,
            projectId,
            displayTitle,
            asyncStatus,
            sourceCreatedAt,
            sourceUpdatedAt,
        } = raw;
        if (
            host !== hostId ||
            sourceKind !== "chatgpt" ||
            !isThreadId(threadId) ||
            !validCloudOrigin(conversationOrigin)
        ) {
            invalid++;
            return;
        }
        const project = isCloudProjectId(projectId) ? projectId : null;
        const row = cloudConversation({
            id: threadId,
            title: displayTitle,
            conversation_origin: conversationOrigin,
            gizmo_id: project,
            async_status: asyncStatus,
            create_time: sourceCreatedAt,
            update_time: sourceUpdatedAt,
            is_archived: false,
        });
        addClientRow(result, row);
        if (projectId != null && !project) result.conflicts.add(threadId);
        if (result.rows.get(threadId) === row) selected.set(threadId, { ...raw, threadId });
    }
    return { add, finish: () => ({ ...result, invalid, selected }) };
}

const pageSize = 100;
const maxPages = 200;
const pageLimit = cloudIssue.catalogLimit;

async function readPages(
    catalog: ClientCatalog,
    hostId: string,
    add: (value: unknown) => void,
    current: () => void,
) {
    const seen = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < maxPages; page++) {
        current();
        let response: unknown;
        try {
            response = await catalog.readPage({
                hostId,
                limit: pageSize,
                sortKey: "updated_at",
                sourceHistory: false,
                ...(cursor && { cursor }),
            });
        } catch {
            current();
            return cloudIssue.catalogRead;
        }
        current();
        const { entries, nextCursor } = object(response) ?? {};
        if (!Array.isArray(entries) || entries.length > pageSize) return cloudIssue.catalogPage;
        for (const value of entries) add(value);
        if (nextCursor === null) return;
        if (
            typeof nextCursor !== "string" ||
            !nextCursor ||
            seen.has(nextCursor) ||
            !entries.length
        )
            return cloudIssue.catalogCursor;
        seen.add(nextCursor);
        cursor = nextCursor;
    }
    return pageLimit;
}

function retainUnverified(previous: ClientRows, latest: ClientRows, pending: Set<ThreadId>) {
    for (const [id, row] of previous.rows) {
        const confirmed = latest.rows.get(id);
        if (confirmed?.origin === row.origin) continue;
        if (!confirmed) pending.add(id);
        addClientRow(latest, row);
    }
}

type CatalogStatus = NonNullable<ReturnType<typeof statusFor>>;

function scanState(issue: string | undefined, after: CatalogStatus | undefined, stable: boolean) {
    if (issue === pageLimit) return "truncated";
    if (issue || !after) return "unverified";
    return stable ? "local-end" : "changed";
}

export interface CatalogMemory {
    saved?: {
        hostId: string;
        status: CatalogStatus;
        at: number;
        rows: Map<ThreadId, CloudConversation>;
    };
}

export async function readClientCatalog(
    catalog: ClientCatalog,
    account: DesktopAccount,
    current: () => void,
    memory?: CatalogMemory,
) {
    const hostId = `chatgpt:${account.accountId}:${account.userId}`;
    const status = async () => {
        current();
        const result = await catalog.readStatus();
        current();
        return statusFor(result, hostId);
    };
    async function scan(before: CatalogStatus) {
        const entries = collectEntries(hostId);
        const issue = await readPages(catalog, hostId, entries.add, current);
        const after = await status().catch(() => undefined);
        current();
        const stable = sameJsonValue(before, after);
        const state = scanState(issue, after, stable);
        const latest = entries.finish();
        const pending = new Set<ThreadId>(stable ? [] : latest.rows.keys());
        const issues: string[] = [];
        if (issue) issues.push(issue);
        if (!stable) issues.push(after ? cloudIssue.catalogUnstable : cloudIssue.catalogUnknown);
        if (after && !after.catalogComplete) issues.push(cloudIssue.catalogIncomplete);
        return { state, after, ...before, ...latest, pending, issues } as const;
    }
    const before = await status();
    if (!before) return { state: "not-attached" } as const;
    const cached = memory?.saved;
    if (
        cached &&
        cached.hostId === hostId &&
        Date.now() - cached.at < 30000 &&
        sameJsonValue(cached.status, before)
    ) {
        return {
            ...before,
            state: "local-end" as const,
            entries: [] as ClientEntry[],
            issues: [] as string[],
            rows: structuredClone(cached.rows),
            pending: new Set<ThreadId>(),
            conflicts: new Set<ThreadId>(),
            invalid: 0,
            after: before,
        };
    }
    if (memory) delete memory.saved;
    let latest = await scan(before);
    if (latest.state === "changed" && latest.after) {
        const first = latest;
        latest = await scan(latest.after);
        retainUnverified(first, latest, latest.pending);
        if (latest.state === "local-end" && latest.pending.size)
            latest.issues.push(cloudCatalogCounts.pending(latest.pending.size));
    }
    const { selected, ...result } = latest;
    const entries = [...selected.values()].filter(
        ({ threadId }) => !result.conflicts.has(threadId) && !result.pending.has(threadId),
    );
    if (
        memory &&
        result.state === "local-end" &&
        !result.conflicts.size &&
        !result.pending.size &&
        !result.invalid &&
        !result.issues.length
    ) {
        memory.saved = {
            hostId,
            status: { revision: result.revision, catalogComplete: result.catalogComplete },
            at: Date.now(),
            rows: structuredClone(result.rows),
        };
    }
    return { ...result, entries } as const;
}
