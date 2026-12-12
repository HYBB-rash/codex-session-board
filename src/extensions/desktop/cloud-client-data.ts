import { object } from "../../object.js";
import { cloudArchiveTranscript, cloudTime, type LoadedCloudActivity } from "../cloud-activity.js";
import {
    type CloudConversation,
    type CloudDirectory,
    type CloudProject,
    cloudConversation,
    isCloudProjectId,
    sameCloudTime,
} from "../cloud-directory.js";
import {
    type ClientCatalog,
    type ClientEntry,
    type QueryClient,
    readClientCatalog,
} from "./cloud-client-catalog.js";
import { type DesktopAccount, isThreadId, type ThreadId } from "./identity.js";

export const waitingForClient = "等待客户端加载最新一轮，加载后将自动核对";
export type ClientDirectory = CloudDirectory & { coverage: "local" | "offline" };

function summary(entry: ClientEntry) {
    return cloudConversation({
        id: entry.threadId,
        title: entry.displayTitle,
        conversation_origin: entry.conversationOrigin,
        gizmo_id: entry.projectId,
        async_status: entry.asyncStatus,
        create_time: entry.sourceCreatedAt,
        update_time: entry.sourceUpdatedAt,
        is_archived: false,
    });
}

function readProjects(pages: unknown[], unverified: unknown, projects: Map<string, string>) {
    const skip = new Set(Array.isArray(unverified) ? unverified : []);
    for (const page of pages) {
        const items = object<"items">(page)?.items;
        if (!Array.isArray(items)) continue;
        for (const project of items) {
            const { id, display } = project?.gizmo?.gizmo ?? {};
            if (!isCloudProjectId(id) || skip.has(id)) continue;
            if (typeof display?.name === "string" && display.name.trim())
                projects.set(id, display.name.trim());
        }
    }
}

function parseConversation(raw: unknown, exact = false) {
    try {
        return cloudConversation(raw, exact);
    } catch {
        return undefined;
    }
}

function readArchive(
    pages: unknown[],
    archived: Map<ThreadId, CloudConversation>,
    account: DesktopAccount,
) {
    for (const page of pages) {
        const items = object<"items">(object<"page">(page)?.page)?.items;
        if (!Array.isArray(items)) continue;
        for (const raw of items) {
            if (
                raw?.is_temporary_chat ||
                (raw?.workspace_id != null && raw.workspace_id !== account.accountId)
            )
                continue;
            const row = parseConversation(raw);
            if (row?.archived) archived.set(row.id, row);
        }
    }
}

function* loadedQueries(client: QueryClient | undefined) {
    for (const query of client?.getQueryCache().getAll() ?? []) {
        const { queryKey, state } = object(query) ?? {};
        if (!Array.isArray(queryKey)) continue;
        const { status, fetchStatus, isInvalidated, data } = object(state) ?? {};
        if (status !== "success" || fetchStatus !== "idle" || isInvalidated !== false) continue;
        yield { queryKey, data };
    }
}

function clientQueries(client: QueryClient | undefined, account: DesktopAccount) {
    const details = new Map<ThreadId, unknown>();
    const archived = new Map<ThreadId, CloudConversation>();
    const projects = new Map<string, string>();
    for (const { queryKey, data } of loadedQueries(client)) {
        const [name, id, , owner] = queryKey;
        if (name === "chatgpt-conversation" && queryKey.length === 2 && isThreadId(id)) {
            details.set(id, details.has(id) ? null : data);
            continue;
        }
        const { pages, unverifiedProjectIds } = object(data) ?? {};
        if (!Array.isArray(pages)) continue;
        if (name === "chatgpt-archived-conversations" && owner === account.accountId)
            readArchive(pages, archived, account);
        if (name === "chatgpt-projects") readProjects(pages, unverifiedProjectIds, projects);
    }
    return { details, archived, projects };
}

function matchingDetail(row: CloudConversation, value: unknown, account: DesktopAccount) {
    const raw = object<
        "conversation_id" | "is_temporary_chat" | "workspace_id" | "is_archived" | "update_time"
    >(value);
    if (
        !raw ||
        raw.conversation_id !== row.id ||
        raw.is_temporary_chat ||
        raw.is_archived !== row.archived ||
        (raw.workspace_id != null && raw.workspace_id !== account.accountId) ||
        !row.updatedAt ||
        !sameCloudTime(row.updatedAt, cloudTime(raw.update_time))
    )
        return;
    const detail = parseConversation(raw, true);
    if (!detail) return;
    if (
        detail.origin !== row.origin ||
        detail.projectId !== row.projectId ||
        Boolean(detail.running) !== Boolean(row.running)
    )
        return;
    return { raw, detail };
}

function populate(
    directory: ClientDirectory,
    entries: readonly ClientEntry[],
    client: QueryClient | undefined,
    account: DesktopAccount,
    rows: Map<ThreadId, CloudConversation>,
    transcripts: Map<ThreadId, unknown>,
) {
    const { details, archived, projects } = clientQueries(client, account);
    const linked = new Set(entries.map((entry) => entry.projectId));
    for (const entry of entries) rows.set(entry.threadId, summary(entry));
    for (const [id, row] of archived) {
        if (rows.has(id)) directory.conflicts.push(id);
        else rows.set(id, row);
    }
    const conflicts = new Set(directory.conflicts);
    for (const [id, row] of rows) {
        if (conflicts.has(id)) continue;
        const match = matchingDetail(row, details.get(id), account);
        if (!match) continue;
        if (row.archived) {
            transcripts.set(id, match.raw);
            row.transcriptLoaded = true;
        } else rows.set(id, { ...row, activity: match.detail.activity ?? null });
    }
    directory.conversations = [...rows.values()];
    directory.projects = [...projects].flatMap<CloudProject>(([id, title]) =>
        linked.has(id) ? [{ id, title }] : [],
    );
}

export async function readClientData(
    catalog: ClientCatalog | undefined,
    client: QueryClient | undefined,
    account: DesktopAccount,
    current: () => void,
    online: () => boolean,
) {
    current();
    const local =
        catalog && online() ? await readClientCatalog(catalog, account, current) : undefined;
    current();
    const directory: ClientDirectory = {
        coverage: online() ? "local" : "offline",
        conversations: [],
        projects: [],
        conflicts: [],
        issues: [],
    };
    const rows = new Map<ThreadId, CloudConversation>();
    const transcripts = new Map<ThreadId, unknown>();
    if (directory.coverage !== "offline") {
        if (local?.state !== "local-end") throw new Error("客户端会话目录尚未就绪");
        populate(directory, local.entries, client, account, rows, transcripts);
    }
    current();
    function read(id: ThreadId) {
        const row = rows.get(id);
        if (!row || directory.conflicts.includes(id)) throw new Error(waitingForClient);
        return row;
    }
    return {
        directory,
        read,
        observeVisible(
            visible: { id: ThreadId; activity: LoadedCloudActivity | null } | undefined,
        ) {
            if (!visible) return;
            const row = rows.get(visible.id);
            if (!row || row.archived || directory.conflicts.includes(visible.id)) return;
            const phase = visible.activity?.phase;
            const stale =
                phase?.terminal && (row.running || (row.activity?.phase?.at ?? 0) > phase.at);
            row.activity = stale ? null : visible.activity;
            if (row.activity?.phase) row.running = !row.activity.phase.terminal;
        },
        transcript(id: ThreadId) {
            const row = read(id);
            if (!row.archived || !transcripts.has(id))
                throw new Error("客户端尚未加载此归档会话的正文");
            return { row, transcript: cloudArchiveTranscript(transcripts.get(id)) };
        },
    };
}
