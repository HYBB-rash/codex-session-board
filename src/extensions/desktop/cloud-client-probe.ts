import { object } from "../../object.js";
import { isCloudProjectId } from "../cloud-directory.js";
import { cloudThreadOnRoute } from "./conversation-route.js";
import { type DesktopAccount, isThreadId } from "./identity.js";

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

function countEntries(hostId: string) {
    const ids = new Set<string>();
    const stats = { work: 0, noOrigin: 0, other: 0, withProject: 0, withAsyncStatus: 0 };
    function accept(value: unknown) {
        const row = object<
            | "hostId"
            | "sourceKind"
            | "threadId"
            | "conversationOrigin"
            | "projectId"
            | "asyncStatus"
        >(value);
        if (
            row?.hostId !== hostId ||
            row.sourceKind !== "chatgpt" ||
            !isThreadId(row.threadId) ||
            ids.has(row.threadId)
        )
            throw new Error("本机目录会话身份冲突");
        ids.add(row.threadId);
        if (row.conversationOrigin === "tpp") stats.work++;
        else if (row.conversationOrigin == null) stats.noOrigin++;
        else stats.other++;
        if (isCloudProjectId(row.projectId)) stats.withProject++;
        if (typeof row.asyncStatus === "number") stats.withAsyncStatus++;
    }
    return { accept, result: () => ({ count: ids.size, ...stats }) };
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

async function readCatalog(catalog: ClientCatalog, hostId: string, current: () => void) {
    const status = async () => {
        const result = await catalog.readStatus();
        current();
        return statusFor(result, hostId);
    };
    const before = await status();
    if (!before) return { state: "not-attached" } as const;
    const rows = countEntries(hostId);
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
        for (const entry of page.entries) rows.accept(entry);
        cursor = page.nextCursor;
        if (cursors.size >= 200) return { state: "truncated" } as const;
    } while (cursor);
    const after = await status();
    if (after?.revision !== before.revision || after.catalogComplete !== before.catalogComplete)
        return { state: "changed" } as const;
    return { state: "local-end", ...after, ...rows.result() } as const;
}

function cacheStats() {
    return {
        queries: 0,
        loaded: 0,
        pending: 0,
        errors: 0,
        invalidated: 0,
        malformed: 0,
        rows: 0,
        more: 0,
    };
}

type Stats = ReturnType<typeof cacheStats>;

function validItems(items: unknown, kind: string): items is unknown[] {
    if (!Array.isArray(items)) return false;
    return kind === "projects"
        ? items.every((item) => isCloudProjectId(item?.gizmo?.gizmo?.id))
        : items.every((item) => isThreadId(item?.id));
}

function countPages(data: unknown, stats: Stats, kind: string) {
    const { pages, unverifiedProjectIds } = object(data) ?? {};
    if (!Array.isArray(pages) || !pages.length) return false;
    let rows = 0;
    for (const page of pages) {
        const items = kind === "archive" ? page?.page?.items : page?.items;
        if (!validItems(items, kind)) return false;
        rows += items.length;
    }
    stats.rows += rows;
    const last = pages.at(-1);
    if (
        last.cursor != null ||
        last.nextOffset != null ||
        last.offset + last.limit < last.total ||
        (Array.isArray(unverifiedProjectIds) && unverifiedProjectIds.length)
    )
        stats.more++;
    return true;
}

function cacheKind(key: unknown[], accountId: string, threadId?: string) {
    const [name, second, third, fourth] = key;
    switch (name) {
        case "chatgpt-conversations":
            if (second === "tpp") return "work";
            return fourth === true ? "chat" : "mixed";
        case "chatgpt-archived-conversations":
            return fourth === accountId ? "archive" : undefined;
        case "chatgpt-projects":
            return "projects";
        case "chatgpt-project-conversations":
            return isCloudProjectId(second) && typeof third === "number"
                ? "projectThreads"
                : undefined;
        case "chatgpt-conversation":
            return threadId && second === threadId ? "currentDetail" : undefined;
        default:
            return;
    }
}

function inspectQuery(stats: Stats, kind: string, state: unknown, threadId?: string) {
    stats.queries++;
    const { data, status, isInvalidated } = object(state) ?? {};
    if (isInvalidated) stats.invalidated++;
    if (status === "error") stats.errors++;
    if (status === "pending") stats.pending++;
    if (data === undefined) return;
    if (kind === "currentDetail") {
        if (object<"conversation_id">(data)?.conversation_id !== threadId) {
            stats.malformed++;
            return;
        }
        stats.rows++;
    } else if (!countPages(data, stats, kind)) {
        stats.malformed++;
        return;
    }
    stats.loaded++;
}

function inspectCache(client: QueryClient, account: DesktopAccount, path?: string) {
    const threadId = cloudThreadOnRoute(path);
    const cache = client.getQueryCache();
    const groups = {
        chat: cacheStats(),
        work: cacheStats(),
        mixed: cacheStats(),
        archive: cacheStats(),
        projects: cacheStats(),
        projectThreads: cacheStats(),
        currentDetail: cacheStats(),
    };
    for (const entry of cache.getAll()) {
        const { queryKey, state } = object(entry) ?? {};
        if (!Array.isArray(queryKey)) continue;
        const kind = cacheKind(queryKey, account.accountId, threadId);
        if (!kind) continue;
        inspectQuery(groups[kind], kind, state, threadId);
    }
    return { observable: typeof cache.subscribe === "function", ...groups };
}

export async function probeCloudClient(
    scope: { queryClient?: QueryClient },
    catalog: ClientCatalog | undefined,
    account: DesktopAccount,
    current: () => void,
    route: () => string | undefined,
) {
    current();
    const hostId = `chatgpt:${account.accountId}:${account.userId}`;
    const directory = catalog
        ? await readCatalog(catalog, hostId, current).catch(
              () => ({ state: "unverified" }) as const,
          )
        : ({ state: "unsupported" } as const);
    current();
    const path = route();
    const cache =
        scope.queryClient && typeof scope.queryClient.getQueryCache === "function"
            ? inspectCache(scope.queryClient, account, path)
            : null;
    current();
    return {
        directory,
        cache,
        cloudRoute: !!cloudThreadOnRoute(path),
        cloudCoverage: "unknown" as const,
    };
}

export type CloudClientProbe = Awaited<ReturnType<typeof probeCloudClient>>;
