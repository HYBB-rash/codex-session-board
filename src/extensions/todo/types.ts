import type { HostId, ThreadId } from "../desktop/connection.js";

export interface TodoTarget {
    hostId: HostId;
    storeId: string;
    projectId: string | null;
    cwd: string;
}

export interface ComposerDocument {
    type: string;
    attrs?: {
        fsPath?: unknown;
        path?: unknown;
        label?: unknown;
        name?: unknown;
        promptLinkLabel?: unknown;
    };
    content?: ComposerDocument[];
}

export interface TodoAttachmentInput {
    id?: string;
    name: string;
    kind: "image" | "file";
    mime?: string;
    dataBase64?: string;
    path?: string;
}

const maxBytes = 24 * 1024 * 1024;
export const todoAttachmentLimit = { bytes: maxBytes, base64: Math.ceil(maxBytes / 3) * 4 };

export interface TodoAttachment extends Pick<TodoAttachmentInput, "id" | "name" | "kind"> {
    mime: string;
    digest: string;
    byteLength: number;
}

export interface TodoSelection {
    model: string | null;
    serviceTier: string | null;
}

export const sameSelection = (left: TodoSelection, right: TodoSelection) =>
    left.model === right.model && left.serviceTier === right.serviceTier;

export interface TodoSettings {
    model: string | null;
    serviceTier?: string | null;
    effort: string | null;
    explicitEffort?: boolean;
    mode: "default" | "plan";
    permission: {
        mode: string;
        profileId?: string | null;
        useOverride?: boolean;
        approvalPolicy?: unknown;
        selection?: unknown;
    };
    worktree: {
        startingState:
            | { type: "working-tree" }
            | { type: "branch"; branchName: string; remoteRef?: string };
        environmentConfigPath: string | null;
    } | null;
}

export interface TodoInput {
    hostId: string;
    cwd: string | null;
    text: string;
    persisted: string;
    document: ComposerDocument;
    attachments: TodoAttachmentInput[];
    settings: TodoSettings;
}

export type SavedTodoInput = Omit<TodoInput, "attachments"> & { attachments: TodoAttachment[] };

interface Attempt {
    operation: string;
    cwd: string;
    worktreeRoot?: string;
    worktreeCheckout?: WorktreeCheckout;
}

export interface WorktreeCheckout {
    cwd: string;
    gitDirectory: string;
    commit: string;
    ref: string;
}

interface Dispatch extends Attempt {
    threadId: ThreadId;
    messageId: string;
}

export type TodoPhase =
    | { kind: "draft" }
    | ({ kind: "retry"; message: string } & Pick<Attempt, "worktreeRoot" | "worktreeCheckout">)
    | (Attempt & { kind: "preparing"; expiresAt: number })
    | (Dispatch & { kind: "sending" | "checking" })
    | (Dispatch & { kind: "placing" | "complete"; turnId: string; deleted?: never })
    | { kind: "complete"; deleted: true; threadId: "" };

export const todoEditable = (status: TodoPhase["kind"] | "starting") =>
    status === "draft" || status === "retry";

export interface TodoRecord {
    id: string;
    sequence: number;
    revision: number;
    operation: string;
    updatedAt: number;
    target: TodoTarget;
    input: SavedTodoInput;
    phase: TodoPhase;
    lastRun?: {
        operation: string;
        revision: number;
        selection: TodoSelection;
        actual?: TodoSelection;
        source?: "thread" | "turn";
    };
}

export const todoEffort = (settings: TodoSettings) =>
    (settings.explicitEffort ?? Boolean(settings.model)) ? settings.effort : null;

export function savedSelection(settings: TodoSettings): TodoSelection {
    return { model: settings.model ?? null, serviceTier: settings.serviceTier ?? null };
}

export function cardSelection(record: TodoRecord): TodoSelection {
    if (record.phase.kind === "retry" && record.lastRun) {
        const { actual, selection } = record.lastRun;
        return actual?.model && actual.serviceTier ? actual : selection;
    }
    return savedSelection(record.input.settings);
}

export interface TodoOpenRequest {
    id?: string;
    hostId: string;
    projectId?: string | null;
    revision?: number;
}

export interface TodoDeleteRequest extends Pick<TodoRecord, "id" | "revision" | "sequence"> {
    hostId: HostId;
    operation: string;
}

export interface TodoRunVersion extends Pick<TodoRecord, "id" | "revision" | "sequence"> {
    hostId: HostId;
    accountScope: string;
    storeId: string;
}

export interface TodoRunRequest extends TodoRunVersion {
    operation: string;
    selection: TodoSelection;
}

export const newRunOperation = (sequence: number) => `${sequence}.${crypto.randomUUID()}`;

export type TodoDeleteResult =
    | { status: "deleted" }
    | { status: "rejected"; message: string }
    | { status: "unchanged" };

export interface TodoComposerBinding {
    id: string;
    hostId: string;
    projectId: string | null;
    cwd: string | null;
    input?: TodoInput;
}
