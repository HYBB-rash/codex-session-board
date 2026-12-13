import { errorText } from "../error-text.js";
import { object } from "../object.js";
import {
    type CloudActivity,
    type CloudRecordEvidence,
    cloudActivity,
    cloudTime,
} from "./cloud-activity.js";
import { isCloudRateLimited } from "./cloud-rate-limit.js";
import { isThreadId, type ThreadId } from "./desktop/identity.js";

export interface CloudConversation {
    id: ThreadId;
    title: string;
    projectId: string | null;
    historyHasNoGizmo?: true;
    origin: string | null;
    archived: boolean;
    transcriptLoaded?: true;
    archiveConfirmedAt?: number | undefined;
    createdAt: number | null;
    updatedAt: number | null;
    running?: boolean;
    nativeReadOnly?: true;
    storedOnly?: true;
    activity?: CloudActivity | null;
    recordEvidence?: CloudRecordEvidence | undefined;
    recentReplyAt?: number | null;
}

export interface CloudProject {
    id: string;
    title: string;
}

export const cloudProjectKey = (id: string) => JSON.stringify(["chatgpt", id]);

export function uniqueCloudProjects(projects: CloudProject[]) {
    if (new Set(projects.map(({ id }) => id)).size !== projects.length)
        throw new Error("App 云端项目目录含重复 ID");
    return projects;
}

export interface CloudDirectory {
    conversations: CloudConversation[];
    projects: CloudProject[];
    issues: string[];
    conflicts: ThreadId[];
    rateLimited?: true;
    cloudSync?: import("./desktop/cloud-history.js").HistoryProgress;
}

interface HistoryAnchor {
    offset: number;
    nextOffset: number;
    pages: number;
}

interface HistoryCheckpoint {
    anchor: HistoryAnchor;
    rows: CloudConversation[];
}

export type CloudDirectoryCheckpoint = { rows: CloudConversation[] } & (
    | { stage: "active"; history: HistoryCheckpoint }
    | { stage: "archived"; history?: HistoryCheckpoint }
    | { stage: "projects" }
);

export type CloudDirectoryScan = CloudDirectory & { checkpoint?: CloudDirectoryCheckpoint };

export function sameCloudTime(first: number | null, second: number | null) {
    if (first === null || second === null) return first === second;
    return Math.abs(first - second) < 0.0011;
}

export function cloudReplyTime(row?: CloudConversation) {
    return row?.activity ? row.activity.replyAt : row?.recentReplyAt;
}

export function retainCloudReplyTime(
    row: CloudConversation,
    previous: number | null | undefined,
): CloudConversation {
    return cloudReplyTime(row) === undefined && previous !== undefined
        ? { ...row, recentReplyAt: previous }
        : row;
}

export function retainCloudArchiveConfirmation(row: CloudConversation, previous?: number) {
    return row.archived && row.archiveConfirmedAt === undefined && previous !== undefined
        ? { ...row, archiveConfirmedAt: previous }
        : row;
}

interface HistoryPage {
    items: unknown[];
    offset: number;
    limit: number;
    total: number;
}

export interface CloudHistoryWindow {
    rows: CloudConversation[];
    nextOffset: number | null;
    readStartedAt?: number;
}

interface ProjectPage {
    items: unknown[];
    cursor: string | null | undefined;
}

export interface CloudDirectoryReader {
    history(archived: boolean, offset: number): Promise<HistoryPage>;
    projects(): Promise<CloudProject[]>;
    projectPage(id: string, cursor: string | null): Promise<ProjectPage>;
    current(): void;
}

export function isCloudProjectId(value: unknown): value is string {
    return typeof value === "string" && /^g-[a-z]-[\da-z-]{1,100}$/i.test(value);
}

function clientActivity(
    raw: Partial<Record<"async_status" | "conversation_origin" | "is_read_only", unknown>>,
    exact: boolean,
) {
    const busy =
        raw.async_status === 7 ||
        (raw.conversation_origin == null && (raw.async_status === 5 || raw.async_status === 6));
    return {
        ...((busy || raw.async_status === 3) && { running: true }),
        ...(raw.is_read_only === true && { nativeReadOnly: true as const }),
        ...(exact && { activity: busy ? null : cloudActivity(raw, raw.async_status === 3) }),
    };
}

export function cloudConversation(value: unknown, exact = false): CloudConversation {
    const raw = object<
        | "id"
        | "conversation_id"
        | "is_archived"
        | "gizmo_id"
        | "conversation_origin"
        | "title"
        | "create_time"
        | "update_time"
        | "async_status"
        | "is_read_only"
    >(value);
    const id = raw?.[exact ? "conversation_id" : "id"];
    if (!raw || !isThreadId(id) || typeof raw.is_archived !== "boolean")
        throw new Error("App 云端会话回执不完整");
    if (
        raw.gizmo_id != null &&
        (typeof raw.gizmo_id !== "string" || !/^g-[\da-z-]{1,100}$/i.test(raw.gizmo_id))
    )
        throw new Error("App 云端 Gizmo ID 无效");
    if (raw.conversation_origin != null && typeof raw.conversation_origin !== "string")
        throw new Error("App 云端会话来源无效");
    return {
        id,
        title: typeof raw.title === "string" && raw.title.trim() ? raw.title : "未命名会话",
        projectId: isCloudProjectId(raw.gizmo_id) ? raw.gizmo_id : null,
        origin: raw.conversation_origin || null,
        archived: raw.is_archived,
        createdAt: cloudTime(raw.create_time),
        updatedAt: cloudTime(raw.update_time),
        ...clientActivity(raw, exact),
    };
}

export function cloudHistoryWindow(
    page: HistoryPage,
    archived: boolean,
    offset: number,
): CloudHistoryWindow {
    const end = offset + page.items.length;
    if (
        !Number.isSafeInteger(page.total) ||
        page.total < 0 ||
        !Number.isSafeInteger(page.limit) ||
        page.limit < 1 ||
        page.offset !== offset ||
        page.items.length > page.limit ||
        (!page.items.length ? page.total > offset : page.total < end) ||
        (page.items.length > 0 && page.items.length < page.limit && page.total !== end)
    )
        throw new Error("App 云端历史分页不完整");
    const rows = page.items.map<CloudConversation>((raw) => {
        const row = cloudConversation(raw);
        return object<"gizmo_id">(raw)?.gizmo_id === null
            ? { ...row, historyHasNoGizmo: true }
            : row;
    });
    if (
        rows.some((row) => row.archived !== archived) ||
        new Set(rows.map((row) => row.id)).size !== rows.length
    )
        throw new Error("App 云端历史含重复或归档状态冲突");
    return { rows, nextOffset: end < page.total ? end : null };
}

function appendPage(
    rows: Map<ThreadId, CloudConversation>,
    conflicts: Set<ThreadId>,
    page: CloudConversation[],
) {
    const seen = new Set<ThreadId>();
    for (const { id } of page) {
        if (rows.has(id) || seen.has(id)) conflicts.add(id);
        else seen.add(id);
    }
    if (seen.size !== page.length) throw new Error("App 云端分页含重复会话");
    for (const row of page) rows.set(row.id, row);
}

async function readHistory(
    read: CloudDirectoryReader,
    archived: boolean,
    rows: Map<ThreadId, CloudConversation>,
    conflicts: Set<ThreadId>,
    progress: { anchor: HistoryAnchor | undefined },
) {
    let offset = 0;
    let completed = 0;
    if (progress.anchor) {
        const anchor = progress.anchor;
        read.current();
        const page = await read.history(archived, anchor.offset);
        read.current();
        const boundary = cloudHistoryWindow(page, archived, anchor.offset);
        const ids = [...rows.keys()].slice(anchor.offset);
        if (
            boundary.nextOffset === anchor.nextOffset &&
            boundary.rows.length === ids.length &&
            boundary.rows.every(({ id }, index) => ids[index] === id)
        ) {
            for (const row of boundary.rows) rows.set(row.id, row);
            offset = anchor.nextOffset;
            completed = anchor.pages;
        } else {
            rows.clear();
            progress.anchor = undefined;
        }
    }
    for (; completed < 160; completed++) {
        read.current();
        const page = await read.history(archived, offset);
        read.current();
        if (page.total < offset) throw new Error("App 云端历史分页不完整");
        const window = cloudHistoryWindow(page, archived, offset);
        appendPage(rows, conflicts, window.rows);
        if (window.nextOffset === null) return;
        progress.anchor = { offset, nextOffset: window.nextOffset, pages: completed + 1 };
        offset = window.nextOffset;
    }
    throw new Error("App 云端历史未到达分页终点");
}

async function readProject(
    read: CloudDirectoryReader,
    project: CloudProject,
    rows: Map<ThreadId, CloudConversation>,
    conflicts: Set<ThreadId>,
) {
    const seen = new Set<string>();
    let cursor: string | null = null;
    for (let index = 0; index < 160; index++) {
        read.current();
        const page = await read.projectPage(project.id, cursor);
        read.current();
        const next = page.cursor ?? null;
        if (next !== null && (!next || seen.has(next))) throw new Error("App 云端项目游标未推进");
        const entries = page.items.map((raw) => cloudConversation(raw));
        if (entries.some(({ projectId }) => projectId && projectId !== project.id))
            throw new Error("App 云端项目归属冲突");
        appendPage(
            rows,
            conflicts,
            entries.map((row) => ({ ...row, projectId: project.id })),
        );
        if (next === null) return;
        cursor = next;
        seen.add(cursor);
    }
    throw new Error("App 云端项目未到达分页终点");
}

function mergeRows(
    conversations: Map<ThreadId, CloudConversation>,
    conflicts: Set<ThreadId>,
    rows: ReadonlyMap<ThreadId, CloudConversation>,
) {
    for (const [id, row] of rows) {
        if (conflicts.has(id)) continue;
        const existing = conversations.get(id);
        if (
            existing &&
            (existing.archived !== row.archived ||
                (existing.projectId && row.projectId && existing.projectId !== row.projectId))
        ) {
            conflicts.add(id);
        } else {
            conversations.set(
                id,
                existing ? { ...existing, projectId: existing.projectId ?? row.projectId } : row,
            );
        }
    }
}

async function readStage<T>(
    read: CloudDirectoryReader,
    issues: string[],
    label: string,
    work: () => Promise<T>,
) {
    read.current();
    try {
        return await work();
    } catch (error) {
        read.current();
        issues.push(`${label}：${errorText(error)}`);
        if (isCloudRateLimited(error)) throw error;
        return undefined;
    }
}

export async function readCloudDirectory(
    read: CloudDirectoryReader,
    checkpoint?: CloudDirectoryCheckpoint,
): Promise<CloudDirectoryScan> {
    const conversations = new Map(checkpoint?.rows.map((row) => [row.id, row]));
    const conflicts = new Set<ThreadId>();
    const issues: string[] = [];
    let projects: CloudProject[] = [];
    let suspended: CloudDirectoryCheckpoint | undefined;
    let rateLimited = false;
    async function readRows(
        label: string,
        readPage: (rows: Map<ThreadId, CloudConversation>) => Promise<void>,
        rows = new Map<ThreadId, CloudConversation>(),
    ) {
        try {
            await readStage(read, issues, label, () => readPage(rows));
        } finally {
            mergeRows(conversations, conflicts, rows);
        }
    }

    async function history(archived: boolean, saved?: HistoryCheckpoint) {
        const rows = new Map(saved?.rows.map((row) => [row.id, row]));
        const progress = { anchor: saved?.anchor };
        const active = archived ? [...conversations.values()] : [];
        try {
            await readRows(
                archived ? "归档会话" : "活动会话",
                () => readHistory(read, archived, rows, conflicts, progress),
                rows,
            );
        } catch (error) {
            const history = progress.anchor && {
                anchor: progress.anchor,
                rows: [...rows.values()],
            };
            if (archived)
                suspended = { stage: "archived", rows: active, ...(history && { history }) };
            else if (history) suspended = { stage: "active", rows: [], history };
            throw error;
        }
    }

    try {
        if (!checkpoint || checkpoint.stage === "active") await history(false, checkpoint?.history);
        if (checkpoint?.stage !== "projects")
            await history(true, checkpoint?.stage === "archived" ? checkpoint.history : undefined);
        suspended = { stage: "projects", rows: [...conversations.values()] };
        projects =
            (await readStage(read, issues, "项目目录", async () =>
                uniqueCloudProjects(await read.projects()),
            )) ?? [];
        for (const project of projects)
            await readRows(project.title, (rows) => readProject(read, project, rows, conflicts));
    } catch (error) {
        if (!isCloudRateLimited(error)) throw error;
        rateLimited = true;
    }
    read.current();
    for (const id of conflicts) conversations.delete(id);
    return {
        conversations: [...conversations.values()],
        projects,
        issues,
        conflicts: [...conflicts],
        ...(rateLimited && { rateLimited: true }),
        ...(rateLimited && suspended && issues.length === 1 && !conflicts.size
            ? { checkpoint: suspended }
            : {}),
    };
}
