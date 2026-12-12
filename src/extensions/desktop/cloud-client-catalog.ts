import { object } from "../../object.js";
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

export interface ClientEntry {
    threadId: ThreadId;
    displayTitle?: unknown;
    conversationOrigin?: unknown;
    projectId?: unknown;
    asyncStatus?: unknown;
    sourceCreatedAt?: unknown;
    sourceUpdatedAt?: unknown;
}

function clientEntry(value: unknown, hostId: string): ClientEntry {
    const row = object<"hostId" | "sourceKind" | "threadId">(value);
    if (row?.hostId !== hostId || row.sourceKind !== "chatgpt" || !isThreadId(row.threadId))
        throw new Error("本机目录会话身份冲突");
    return { ...row, threadId: row.threadId };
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
    const rows = new Map<ThreadId, ClientEntry>();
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
        for (const value of page.entries) {
            const entry = clientEntry(value, hostId);
            if (rows.has(entry.threadId)) throw new Error("本机目录会话身份冲突");
            rows.set(entry.threadId, entry);
        }
        cursor = page.nextCursor;
        if (cursors.size >= 200) return { state: "truncated" } as const;
    } while (cursor);
    const after = await status();
    if (after?.revision !== before.revision || after.catalogComplete !== before.catalogComplete)
        return { state: "changed" } as const;
    return { state: "local-end", ...after, entries: [...rows.values()] } as const;
}
