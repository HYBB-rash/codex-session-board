import type { HostId, ThreadId } from "../desktop/connection.js";
import type { PriorityFields } from "../priority-types.js";

export const todoIdPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;

export interface TodoTarget {
    hostId: HostId;
    storeId: string;
    projectId: string | null;
    cwd: string;
}

export interface TodoCard extends PriorityFields {
    id: string;
    hostId: HostId;
    projectId: string | null;
    cwd: string;
    revision: number;
    sequence: number;
    preview: string;
    attachmentCount: number;
    updatedAt: number;
    status: "draft" | "starting" | "checking" | "placing" | "retry";
    message?: string;
    offline?: boolean;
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

export interface TodoAttachment {
    id?: string;
    name: string;
    kind: "image" | "file";
    mime: string;
    digest: string;
    byteLength: number;
}

export interface TodoSettings {
    model: string | null;
    effort: string | null;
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

export const todoEditable = (status: TodoCard["status"] | TodoPhase["kind"]) =>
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
}

export interface TodoOpenRequest {
    id?: string;
    hostId: string;
    projectId?: string | null;
    revision?: number;
}

export type TodoDeleteRequest = Pick<TodoCard, "id" | "hostId" | "revision" | "sequence"> & {
    operation: string;
};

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
