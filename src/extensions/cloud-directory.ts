import { cloudDefaultTitle, cloudIssue } from "../i18n/wire/cloud.js";
import { object } from "../object.js";
import {
    type CloudActivity,
    type CloudRecordEvidence,
    cloudActivity,
    cloudTime,
} from "./cloud-activity.js";
import { isThreadId, type ThreadId } from "./desktop/identity.js";

const conflicts = ["active", "optimistic", "branch", "interruption", "handoff"] as const;
export type CloudPhaseConflict = (typeof conflicts)[number];
export function isCloudPhaseConflict(value: unknown): value is CloudPhaseConflict {
    return conflicts.some((reason) => reason === value);
}

export interface CloudConversation {
    id: ThreadId;
    title: string;
    titleMissing?: true;
    projectId: string | null;
    origin: string | null;
    archived: boolean;
    transcriptLoaded?: true;
    archiveConfirmedAt?: number | undefined;
    createdAt: number | null;
    updatedAt: number | null;
    running?: boolean;
    phaseConflict?: CloudPhaseConflict;
    checkingTurn?: true;
    detailBehind?: true;
    nativeReadOnly?: true;
    storedOnly?: true;
    activity?: CloudActivity | null;
    recordEvidence?: CloudRecordEvidence | undefined;
    recentReplyAt?: number | null;
}

export function invalidatesCloudTerminal(row: CloudConversation) {
    return cloudPhaseConflict(row) !== undefined;
}

export function cloudPhaseConflict(row: CloudConversation): CloudPhaseConflict | undefined {
    if (row.activity?.handoff) return "handoff";
    if (row.activity?.phase) return;
    if (isCloudPhaseConflict(row.phaseConflict)) return row.phaseConflict;
    if (row.running) return "active";
    if (row.activity?.unattributedInterruptionAt !== undefined) return "interruption";
    if (row.activity?.turnId && !row.activity.pendingReply) return "branch";
    return undefined;
}

export interface CloudProject {
    id: string;
    title: string;
    titleMissing?: true;
}

export const cloudProjectKey = (id: string) => JSON.stringify(["chatgpt", id]);

export interface CloudDirectory {
    conversations: CloudConversation[];
    projects: CloudProject[];
    issues: string[];
    conflicts: ThreadId[];
    withdrawn?: ThreadId[];
    cloudSync?: import("./desktop/cloud-history.js").HistoryProgress;
}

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

export function isCloudProjectId(value: unknown): value is string {
    return typeof value === "string" && /^g-[a-z]-[\da-z-]{1,100}$/i.test(value);
}

export function isCloudHandoffStatus(value: unknown) {
    return value === 5 || value === 6 || value === 7;
}

function clientActivity(
    raw: Partial<Record<"async_status" | "conversation_origin" | "is_read_only", unknown>>,
    exact: boolean,
) {
    const busy = isCloudHandoffStatus(raw.async_status);
    const activity = exact ? cloudActivity(raw, raw.async_status === 3) : null;
    return {
        ...((busy || raw.async_status === 3) && { running: true }),
        ...(raw.is_read_only === true && { nativeReadOnly: true as const }),
        ...(exact && { activity: busy && !activity?.waiting ? null : activity }),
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
        throw new Error(cloudIssue.incompleteReply);
    if (
        raw.gizmo_id != null &&
        (typeof raw.gizmo_id !== "string" || !/^g-[\da-z-]{1,100}$/i.test(raw.gizmo_id))
    )
        throw new Error(cloudIssue.projectId);
    if (raw.conversation_origin !== "tpp") throw new Error(cloudIssue.originMissing);
    return {
        id,
        ...(typeof raw.title === "string" && raw.title.trim()
            ? { title: raw.title }
            : { title: cloudDefaultTitle.session, titleMissing: true as const }),
        projectId: isCloudProjectId(raw.gizmo_id) ? raw.gizmo_id : null,
        origin: raw.conversation_origin,
        archived: raw.is_archived,
        createdAt: cloudTime(raw.create_time),
        updatedAt: cloudTime(raw.update_time),
        ...clientActivity(raw, exact),
    };
}
