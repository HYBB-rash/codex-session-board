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

export type ClientRows = ReturnType<typeof clientRows>;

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

function catalogPage(value: unknown, seen: Set<string>) {
    const { entries, nextCursor } = object(value) ?? {};
    if (!Array.isArray(entries) || entries.length > 100) throw new Error("本机目录分页无效");
    if (nextCursor === null) return { entries };
    if (typeof nextCursor !== "string" || !nextCursor || seen.has(nextCursor) || !entries.length)
        throw new Error("本机目录游标无效");
    seen.add(nextCursor);
    return { entries, nextCursor };
}

export async function readClientCatalog(
    catalog: ClientCatalog,
    account: DesktopAccount,
    current: () => void,
) {
    const hostId = `chatgpt:${account.accountId}:${account.userId}`;
    current();
    const status = async () => {
        const result = await catalog.readStatus();
        current();
        return statusFor(result, hostId);
    };
    const before = await status();
    if (!before) return { state: "not-attached" } as const;
    const entries = collectEntries(hostId);
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
        current();
        const response = await catalog.readPage({
            hostId,
            limit: 100,
            sortKey: "updated_at",
            sourceHistory: false,
            ...(cursor && { cursor }),
        });
        current();
        const page = catalogPage(response, cursors);
        for (const value of page.entries) entries.add(value);
        cursor = page.nextCursor;
        if (cursors.size >= 200) return { state: "truncated" } as const;
    } while (cursor);
    const after = await status();
    if (after?.revision !== before.revision || after.catalogComplete !== before.catalogComplete)
        return { state: "changed", ...entries.finish() } as const;
    return { state: "local-end", ...after, ...entries.finish() } as const;
}
