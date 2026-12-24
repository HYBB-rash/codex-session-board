import { cloudDefaultTitle, cloudIssue } from "../../i18n/wire/cloud.js";
import { object } from "../../object.js";
import {
    type CloudConversation,
    type CloudProject,
    cloudConversation,
    isCloudProjectId,
} from "../cloud-directory.js";
import { isCloudRateLimited } from "../cloud-rate-limit.js";
import { addClientRow, validCloudOrigin } from "./cloud-client-catalog.js";
import { writableCloudOrigin } from "./cloud-mutation.js";
import { type DesktopAccount, isThreadId, type ThreadId } from "./identity.js";

export type HistoryPageRequest =
    | { kind: "history"; archived: boolean; offset: number }
    | { kind: "projects"; cursor: string | null }
    | { kind: "project"; cursor: string | null; projectId: string };
export type HistoryBatch = {
    rows: CloudConversation[];
    finishedArchives?: string[];
    projects: CloudProject[];
    conflicts: ThreadId[];
    withdrawn?: ThreadId[];
    next: number | string | null;
    skipped: number;
};
export type HistoryCommand =
    | { action: "sync-page"; run: string; page: HistoryPageRequest }
    | { action: "stop-sync"; run: string };
export const historyRequestMarkers = ["Request:()=>", '"oai-did"', '"origin_changed"'];
interface ClientRequest {
    safeGet(
        path: string,
        input: {
            signal: AbortSignal;
            expectedIdentity: DesktopAccount;
            assertRequestCurrent: () => void;
            parameters: object;
        },
    ): Promise<unknown>;
}
function requestFor(page: HistoryPageRequest) {
    switch (page.kind) {
        case "history":
            return {
                path: "/conversations",
                parameters: {
                    query: {
                        limit: 100,
                        offset: page.offset,
                        order: "updated",
                        is_archived: page.archived,
                        hide_snorlax: false,
                        expand: false,
                    },
                },
            };
        case "projects":
            return {
                path: "/gizmos/snorlax/sidebar",
                parameters: {
                    query: {
                        conversations_per_gizmo: 0,
                        limit: 50,
                        cursor: page.cursor,
                        owned_only: false,
                    },
                },
            };
        case "project":
            return {
                path: "/gizmos/{gizmo_id}/conversations",
                parameters: {
                    path: { gizmo_id: page.projectId },
                    query: { limit: 50, cursor: page.cursor, owned_only: false },
                },
            };
    }
}

function continuation(page: HistoryPageRequest, value: unknown, count: number) {
    const { offset, limit, total, cursor } = object(value) ?? {};
    if (page.kind !== "history") {
        if (cursor === null) return null;
        if (
            typeof cursor !== "string" ||
            !cursor ||
            cursor === page.cursor ||
            cursor.length > 4096 ||
            !count
        )
            throw new Error(cloudIssue.projectCursor);
        return cursor;
    }
    const end = page.offset + count;
    if (
        offset !== page.offset ||
        typeof total !== "number" ||
        !Number.isSafeInteger(total) ||
        total < end ||
        typeof limit !== "number" ||
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        count > limit ||
        (count < limit && total !== end)
    )
        throw new Error(cloudIssue.historyIncomplete);
    return end < total ? end : null;
}
function projectSummary(item: unknown) {
    const { id, display } = object(object<"gizmo">(object<"gizmo">(item)?.gizmo)?.gizmo) ?? {};
    if (!isCloudProjectId(id)) return;
    const name = object<"name">(display)?.name;
    return typeof name === "string" && name.trim()
        ? { id, title: name.trim() }
        : { id, title: cloudDefaultTitle.project, titleMissing: true as const };
}
function historyEntry(page: Exclude<HistoryPageRequest, { kind: "projects" }>, item: unknown) {
    const raw = object<
        "id" | "is_temporary_chat" | "is_deleted" | "is_accessible" | "conversation_origin"
    >(item);
    if (!raw || raw.is_temporary_chat || !isThreadId(raw.id)) return;
    const id = raw.id;
    if (raw.is_deleted === true || raw.is_accessible === false)
        return { kind: "withdrawn", id } as const;
    if (raw.is_deleted || !validCloudOrigin(raw.conversation_origin)) return;
    let row: CloudConversation;
    try {
        row = cloudConversation(raw);
    } catch {
        return { kind: "conflict", id } as const;
    }
    if (!writableCloudOrigin(row.origin)) return;
    if (page.kind === "history") {
        if (row.archived !== page.archived) return { kind: "conflict", id } as const;
    } else {
        if (row.projectId && row.projectId !== page.projectId)
            return { kind: "conflict", id } as const;
        row = { ...row, projectId: page.projectId };
    }
    return { kind: "conversation", row } as const;
}
export async function readHistoryBatch(
    page: HistoryPageRequest,
    owner: DesktopAccount,
    request: ClientRequest,
    current: () => void,
    signal: AbortSignal,
): Promise<HistoryBatch> {
    const { path, parameters } = requestFor(page);
    const check = () => {
        current();
        signal.throwIfAborted();
    };
    check();
    const value = await request.safeGet(path, {
        parameters,
        signal,
        expectedIdentity: owner,
        assertRequestCurrent: check,
    });
    check();
    const items = object<"items">(value)?.items;
    if (!Array.isArray(items) || items.length > 100) throw new Error(cloudIssue.directoryPage);
    const next = continuation(page, value, items.length);
    return { ...collectMetadata(page, owner, items), next };
}
function collectMetadata(page: HistoryPageRequest, owner: DesktopAccount, items: unknown[]) {
    const collection = {
        rows: new Map<ThreadId, CloudConversation>(),
        conflicts: new Set<ThreadId>(),
    };
    const projects = new Map<string, CloudProject>();
    const withdrawn = new Set<ThreadId>();
    let skipped = 0;
    for (const item of items) {
        const source = object<"workspace_id">(item)?.workspace_id;
        if (source != null && source !== owner.accountId)
            throw new Error(cloudIssue.directoryWorkspace);
        if (page.kind === "projects") {
            const project = projectSummary(item);
            if (project && !projects.has(project.id)) projects.set(project.id, project);
            else skipped++;
            continue;
        }
        const entry = historyEntry(page, item);
        switch (entry?.kind) {
            case "withdrawn":
                withdrawn.add(entry.id);
                break;
            case "conflict":
                collection.conflicts.add(entry.id);
                break;
            case "conversation":
                addClientRow(collection, entry.row);
                break;
            case undefined:
                skipped++;
                break;
        }
    }
    for (const id of withdrawn) collection.rows.delete(id);
    for (const id of collection.conflicts) collection.rows.delete(id);
    return {
        rows: [...collection.rows.values()],
        projects: [...projects.values()],
        conflicts: [...collection.conflicts],
        ...(withdrawn.size && { withdrawn: [...withdrawn] }),
        skipped,
    };
}
export async function historyCommand(
    command: HistoryCommand,
    owner: DesktopAccount,
    resolve: (markers: string[]) => Record<string, unknown>,
    current: () => void,
    signal: AbortSignal,
) {
    const event = `codex-enhancer:stop-history:${command.run}`;
    if (command.action === "stop-sync") {
        window.dispatchEvent(new Event(event));
        return null;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    window.addEventListener(event, abort);
    window.addEventListener("offline", abort);
    try {
        if (!navigator.onLine) throw new Error(cloudIssue.offline);
        const { Request: request } = resolve(historyRequestMarkers) as { Request: ClientRequest };
        if (typeof request?.safeGet !== "function") throw new Error(cloudIssue.historyUnavailable);
        const combined = AbortSignal.any([controller.signal, signal, AbortSignal.timeout(12000)]);
        return await readHistoryBatch(command.page, owner, request, current, combined);
    } catch (error) {
        if (isCloudRateLimited(error)) throw new Error(cloudIssue.syncRateLimited);
        if (controller.signal.aborted || signal.aborted) throw new Error(cloudIssue.syncAborted);
        throw error;
    } finally {
        window.removeEventListener(event, abort);
        window.removeEventListener("offline", abort);
    }
}

export interface HistoryProgress {
    state: "running" | "paused" | "read";
    count: number;
    requests: number;
    message: string;
}
