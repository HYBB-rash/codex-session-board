import { object } from "../../object.js";
import { isCloudProjectId } from "../cloud-directory.js";
import {
    type ClientCatalog,
    type ClientEntry,
    type QueryClient,
    readClientCatalog,
} from "./cloud-client-catalog.js";
import { cloudThreadOnRoute } from "./conversation-route.js";
import { type DesktopAccount, isThreadId } from "./identity.js";

export type { ClientCatalog, QueryClient } from "./cloud-client-catalog.js";

function countEntries(entries: readonly ClientEntry[]) {
    const stats = { work: 0, noOrigin: 0, other: 0, withProject: 0, withAsyncStatus: 0 };
    for (const row of entries) {
        if (row.conversationOrigin === "tpp") stats.work++;
        else if (row.conversationOrigin == null) stats.noOrigin++;
        else stats.other++;
        if (isCloudProjectId(row.projectId)) stats.withProject++;
        if (typeof row.asyncStatus === "number") stats.withAsyncStatus++;
    }
    return { count: entries.length, ...stats };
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
    const result = catalog
        ? await readClientCatalog(catalog, account, current).catch(
              () => ({ state: "unverified" }) as const,
          )
        : ({ state: "unsupported" } as const);
    current();
    const directory =
        "rows" in result &&
        (result.invalid ||
            result.conflicts.size ||
            (result.state === "local-end" && result.pending.size))
            ? { state: "unverified" as const }
            : result.state === "local-end"
              ? {
                    state: result.state,
                    revision: result.revision,
                    catalogComplete: result.catalogComplete,
                    ...countEntries(result.entries),
                }
              : { state: result.state };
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
