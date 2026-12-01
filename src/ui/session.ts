import type { SideChatActivity } from "../extensions/side-chat.js";
import type { PreviewSession } from "./preview/mount";

export function sessionDate(value?: number | null) {
    return value
        ? new Date(value * 1000).toLocaleString("zh-CN", {
              month: "numeric",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
          })
        : "尚未读取";
}

export interface BoardSession extends PreviewSession {
    accountScope?: string;
    state: string | null;
    note: string;
    deferReason?: string | null;
    canDefer?: boolean;
    threadId?: string;
    version: number;
    inputVersion: number;
    sectionVersion: string | null;
    readOnly?: boolean;
    manual?: boolean;
    reason?: string;
    placementReason?: string;
    remote?: boolean;
    archived?: boolean;
    canArchive?: boolean;
    archivePending?: boolean;
    archiveChecking?: boolean;
    archiveReason?: string;
    archiveMessage?: string;
    sideChatActivity?: SideChatActivity;
    archiveTurnId?: string | null;
    archiveInputKey?: string | null;
    archiveRestorePending?: boolean;
    canRestore?: boolean;
    archivedAt?: number;
    checkedAt?: number;
    taskStateConfirmedAt?: number;
    presence?: string;
    catalogCurrent?: boolean;
    ordinary?: boolean;
    hostId?: string;
    projectId?: string | null;
    projectIssue?: string | null;
    cwd?: string;
    source?: string;
    followUp?: boolean;
    observationError?: string;
    observationWarning?: string;
    titleSyncPending?: boolean;
    titleSyncError?: string;
}
