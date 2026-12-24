import { cloudCatalogCounts, cloudIssue } from "../../i18n/wire/cloud.js";
import { object } from "../../object.js";
import {
    type CloudActivity,
    cloudArchiveTranscript,
    cloudTime,
    resolvedCloudWait,
} from "../cloud-activity.js";
import {
    type CloudConversation,
    type CloudDirectory,
    type CloudPhaseConflict,
    type CloudProject,
    cloudConversation,
    isCloudProjectId,
    sameCloudTime,
} from "../cloud-directory.js";
import {
    addClientRow,
    type CatalogMemory,
    type ClientCatalog,
    type QueryClient,
    readClientCatalog,
    validCloudOrigin,
} from "./cloud-client-catalog.js";
import type { NativeSubmission } from "./cloud-composer.js";
import type { loadedBranchSignals } from "./cloud-loaded-activity.js";
import { type DesktopAccount, isThreadId, type ThreadId } from "./identity.js";

export const waitingForClient = cloudIssue.clientPending;
export type ClientDirectory = CloudDirectory & {
    coverage: "local" | "offline";
    unverified?: ThreadId[];
    nativeSubmission?: NativeSubmission;
};
type LocalCatalog = Exclude<
    Awaited<ReturnType<typeof readClientCatalog>>,
    { state: "not-attached" }
>;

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
    if (!validCloudOrigin(object<"conversation_origin">(raw)?.conversation_origin)) return;
    try {
        return cloudConversation(raw, exact);
    } catch {
        return undefined;
    }
}

function readArchive(
    pages: unknown[],
    add: (row: CloudConversation) => void,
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
            if (row?.archived) add(row);
        }
    }
}

export function* loadedQueries(client: QueryClient | undefined) {
    for (const query of client?.getQueryCache().getAll() ?? []) {
        const { queryKey, state } = object(query) ?? {};
        if (!Array.isArray(queryKey)) continue;
        const { status, fetchStatus, isInvalidated, data } = object(state) ?? {};
        if (status !== "success" || fetchStatus !== "idle" || isInvalidated !== false) continue;
        yield { queryKey, data };
    }
}

function clientQueries(
    client: QueryClient | undefined,
    account: DesktopAccount,
    add: (row: CloudConversation) => void,
) {
    const details = new Map<ThreadId, unknown>();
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
            readArchive(pages, add, account);
        if (name === "chatgpt-projects") readProjects(pages, unverifiedProjectIds, projects);
    }
    return { details, projects };
}

function olderDetail(row: CloudConversation, value: unknown, updatedAt: number | null) {
    const detail = object<"gizmo_id" | "conversation_origin">(value);
    return (
        row.updatedAt &&
        updatedAt &&
        updatedAt < row.updatedAt &&
        (detail?.gizmo_id ?? null) === row.projectId &&
        detail?.conversation_origin === row.origin
    );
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
        !row.updatedAt
    )
        return;
    const at = cloudTime(raw.update_time);
    if (!sameCloudTime(row.updatedAt, at)) {
        if (olderDetail(row, raw, at)) row.detailBehind = true;
        return;
    }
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
    local: LocalCatalog,
    client: QueryClient | undefined,
    account: DesktopAccount,
    transcripts: Map<ThreadId, unknown>,
) {
    const linked = new Set([...local.rows.values()].map((row) => row.projectId));
    const { details, projects } = clientQueries(client, account, (row) => addClientRow(local, row));
    const { rows, conflicts, pending } = local;
    directory.issues.push(...local.issues);
    if (local.invalid) directory.issues.push(cloudCatalogCounts.skipped(local.invalid));
    if (pending.size) directory.unverified = [...pending];
    directory.conflicts = [...conflicts];
    if (conflicts.size) directory.issues.push(cloudCatalogCounts.conflicts(conflicts.size));
    for (const [id, row] of rows) {
        if (conflicts.has(id) || pending.has(id)) continue;
        const match = matchingDetail(row, details.get(id), account);
        if (!match) continue;
        if (match.detail.nativeReadOnly) row.nativeReadOnly = true;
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
    memory?: CatalogMemory,
) {
    current();
    const local =
        catalog && online()
            ? await readClientCatalog(catalog, account, current, memory)
            : undefined;
    current();
    const directory: ClientDirectory = {
        coverage: online() ? "local" : "offline",
        conversations: [],
        projects: [],
        conflicts: [],
        issues: [],
    };
    const transcripts = new Map<ThreadId, unknown>();
    if (directory.coverage !== "offline") {
        if (!local) throw new Error(cloudIssue.directoryPending);
        if (local.state === "not-attached") directory.issues.push(cloudIssue.localPending);
        else populate(directory, local, client, account, transcripts);
    }
    current();
    return clientView(directory, transcripts);
}

function currentSummary(local?: CloudConversation, saved?: CloudConversation) {
    if (!local || !saved) return local ?? saved;
    if (local.origin !== saved.origin) throw new Error(cloudIssue.originChanged);
    return saved.archived !== local.archived && (saved.updatedAt ?? 0) >= (local.updatedAt ?? 0)
        ? saved
        : local;
}

type Branches = ReturnType<typeof loadedBranchSignals>;
export interface VisibleTurn {
    submission?: NativeSubmission | undefined;
    id: ThreadId;
    activity: CloudActivity | null;
    conflict?: CloudPhaseConflict | undefined;
}
function pendingAssignment(directory: ClientDirectory, { id, submission, activity }: VisibleTurn) {
    if (
        directory.coverage === "local" &&
        submission?.id === id &&
        activity?.turnId === submission.turnId &&
        activity.phase?.state === "in_progress"
    )
        directory.nativeSubmission = submission;
}
function identityConflict(row: CloudConversation, branches: Branches) {
    if (branches.matches(row)) return false;
    branches.bound.forget(row.id);
    row.activity = null;
    row.phaseConflict = "branch";
    return true;
}

function checkBackground(row: CloudConversation, branches: Branches) {
    const { bound, check } = branches;
    if ((row.activity?.phase || bound.has(row.id)) && identityConflict(row, branches)) return;
    if (bound.check(row) || !row.activity?.phase) return;
    const result = check(row.id, row.activity);
    row.activity = result.activity;
    if (result.conflict) row.phaseConflict = result.conflict;
    if (row.activity?.phase) row.running = !row.activity.phase.terminal;
}

function holdsCurrentTurn(cached: CloudActivity, current: CloudActivity) {
    if (cached.turnId !== current.turnId) return false;
    return cached.handoff || (cached.waiting && !resolvedCloudWait(cached, current));
}

function applyVisible(row: CloudConversation, visible: VisibleTurn) {
    const phase = visible.activity?.phase;
    const cached = row.activity;
    const stale = phase?.terminal && (row.running || (cached?.phase?.at ?? 0) > (phase.at ?? 0));
    if (cached && visible.activity && phase?.terminal && holdsCurrentTurn(cached, visible.activity))
        return;
    row.activity = stale ? null : visible.activity;
    if (visible.conflict) row.phaseConflict = visible.conflict;
    if (row.activity?.phase) row.running = !row.activity.phase.terminal;
}

function clientView(directory: ClientDirectory, transcripts: Map<ThreadId, unknown>) {
    const rows = new Map(directory.conversations.map((row) => [row.id, row]));
    const unavailable = new Set([...directory.conflicts, ...(directory.unverified ?? [])]);
    function read(
        id: ThreadId,
        expectedOrigin?: CloudConversation["origin"],
        saved?: CloudConversation,
    ) {
        const previous =
            directory.coverage === "local" && saved?.id === id && saved.origin === expectedOrigin
                ? saved
                : undefined;
        const row = currentSummary(rows.get(id), previous);
        if (!row || unavailable.has(id)) throw new Error(waitingForClient);
        if (expectedOrigin !== undefined && row.origin !== expectedOrigin)
            throw new Error(cloudIssue.originChanged);
        return row;
    }
    return {
        directory,
        read,
        observeBackground(branches: Branches, visible?: ThreadId, target?: ThreadId) {
            branches.bound.retain((id) => {
                const row = rows.get(id);
                if (!unavailable.has(id) && row && !row.archived) return row;
                return undefined;
            });
            const selected = target ? [rows.get(target)] : rows.values();
            for (const row of selected) {
                if (!row || row.archived || unavailable.has(row.id) || row.id === visible) continue;
                checkBackground(row, branches);
            }
        },
        observeVisible(visible: VisibleTurn | undefined, branches?: Branches) {
            if (!visible) return;
            const row = rows.get(visible.id);
            if (unavailable.has(visible.id) || row?.archived) return;
            if (!row) return pendingAssignment(directory, visible);
            if (branches && identityConflict(row, branches)) return;
            if (branches?.bound.check(row, visible.activity)) return;
            applyVisible(row, visible);
        },
        transcript(id: ThreadId, expectedOrigin?: CloudConversation["origin"]) {
            const row = read(id, expectedOrigin);
            if (!row.archived || !transcripts.has(id))
                throw new Error(cloudIssue.missingTranscript);
            return { row, transcript: cloudArchiveTranscript(transcripts.get(id)) };
        },
    };
}
