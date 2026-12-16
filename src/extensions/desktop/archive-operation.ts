import type { ThreadRef } from "./connection.js";
import type { DesktopAccount } from "./identity.js";

export type ArchiveImpact = {
    running: boolean;
    turn: string | null;
    task: { id: string; name: string } | null;
};

export type ArchiveOperation = DesktopAccount &
    ThreadRef &
    (
        | { action: "prepare"; interactive: boolean; active: boolean }
        | { action: "archive"; approved: ArchiveImpact; active: boolean; sideChat: boolean }
        | { action: "read-undo"; undoToken: string }
        | { action: "restore" }
    );

export type ArchiveReply =
    | { status: "approved"; impact: ArchiveImpact }
    | { status: "done"; undoToken?: string }
    | { status: "undone" }
    | { status: "rejected"; message: string }
    | { status: "pending" };
