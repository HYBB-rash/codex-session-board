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
    if (!Array.isArray(hosts)) throw new Error("无法核对本机目录");
    const matches = hosts.filter((host) => host?.hostId === hostId);
    if (!matches.length) return;
    const { revision, isComplete } = matches[0];
    if (matches.length !== 1 || !Number.isSafeInteger(revision) || typeof isComplete !== "boolean")
        throw new Error("本机目录版本无效");
    return { revision: Number(revision), catalogComplete: isComplete };
}

type ClientRows = ReturnType<typeof clientRows>;

function clientRows() {
    const rows = new Map<ThreadId, CloudConversation>();
    const conflicts = new Set<ThreadId>();
    const ambiguous = new Set<ThreadId>();
    function add(row: CloudConversation) {
        const { id } = row;
        if (ambiguous.has(id)) return;
        const previous = rows.get(id);
        if (!previous) rows.set(id, row);
        else if (previous.origin !== row.origin) {
            ambiguous.add(id);
            conflicts.add(id);
            rows.delete(id);
        } else if (previous.archived !== row.archived) conflicts.add(id);
        else if ((row.updatedAt ?? 0) > (previous.updatedAt ?? 0)) rows.set(id, row);
        else if (row.updatedAt === previous.updatedAt && !sameJsonValue(previous, row))
            conflicts.add(id);
    }
    return { rows, conflicts, add };
}

function validOrigin(value: unknown) {
    return value == null || (typeof value === "string" && Boolean(value.trim()));
}

function collectEntries(hostId: string) {
    const result = clientRows();
    const asyncStatuses = new Set<ThreadId>();
    let invalid = 0;
    function add(value: unknown) {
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
        } = object(value) ?? {};
        if (
            host !== hostId ||
            sourceKind !== "chatgpt" ||
            !isThreadId(threadId) ||
            !validOrigin(conversationOrigin)
        ) {
            invalid++;
            return;
        }
        const project = isCloudProjectId(projectId) ? projectId : null;
        if (projectId != null && !project) result.conflicts.add(threadId);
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
        result.add(row);
        if (result.rows.get(threadId) === row) {
            if (typeof asyncStatus === "number") asyncStatuses.add(threadId);
            else asyncStatuses.delete(threadId);
        }
    }
    return { add, finish: () => ({ ...result, invalid, withAsyncStatus: asyncStatuses.size }) };
}

const pageSize = 100;
const maxPages = 200;
const pageLimit = "本机目录达到分页上限";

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
            return "本机目录分页读取失败";
        }
        current();
        const { entries, nextCursor } = object(response) ?? {};
        if (!Array.isArray(entries) || entries.length > pageSize) return "本机目录分页无效";
        for (const value of entries) add(value);
        if (nextCursor === null) return;
        if (
            typeof nextCursor !== "string" ||
            !nextCursor ||
            seen.has(nextCursor) ||
            !entries.length
        )
            return "本机目录游标无效";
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
        latest.add(row);
    }
}

type CatalogStatus = NonNullable<ReturnType<typeof statusFor>>;

function scanState(issue: string | undefined, after: CatalogStatus | undefined, stable: boolean) {
    if (issue === pageLimit) return "truncated";
    if (issue || !after) return "unverified";
    return stable ? "local-end" : "changed";
}

export async function readClientCatalog(
    catalog: ClientCatalog,
    account: DesktopAccount,
    current: () => void,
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
        if (!stable) issues.push(after ? "本机目录持续变化，等待重新核对" : "无法核对本机目录版本");
        if (after && !after.catalogComplete) issues.push("客户端尚未完成本机目录同步");
        return { state, after, ...before, ...latest, pending, issues } as const;
    }
    const before = await status();
    if (!before) return { state: "not-attached" } as const;
    const first = await scan(before);
    if (first.state !== "changed" || !first.after) return first;
    const latest = await scan(first.after);
    retainUnverified(first, latest, latest.pending);
    if (latest.state === "local-end" && latest.pending.size)
        latest.issues.push(`本机目录有 ${latest.pending.size} 条会话等待重新核对`);
    return latest;
}
