import { storageIssue } from "../i18n/wire/storage.js";
import type { BoardLedger } from "./ledger.js";

export interface DraftRecord {
    project: string;
    requestId: string;
    stage: "starting" | "created" | "opened" | "abandoned";
    threadId: string | null;
    source: "legacy" | "native";
}

export interface DraftInput {
    projectId?: string;
    hostId?: string;
    requestId?: string | undefined;
    operationId?: string;
    confirmed?: true;
}

export type DraftResult = {
    requestId?: string;
    operationId?: string;
} & (
    | { ok: true; registration?: boolean; pending?: never; error?: never }
    | { ok: false; registration?: never; pending: true; error: string }
);

export function unresolvedDrafts(ledger: BoardLedger): DraftRecord[] {
    return (ledger.pendingDrafts ?? []).filter(
        ({ stage }) => stage === "starting" || stage === "created",
    );
}

export function stageDraft(ledger: BoardLedger, draft: DraftRecord): BoardLedger {
    const pending = ledger.pendingDrafts ?? [];
    const previous = pending.find(({ requestId }) => requestId === draft.requestId);
    if (previous && (previous.project !== draft.project || previous.source !== draft.source)) {
        throw new Error(storageIssue.draft);
    }
    return {
        ...ledger,
        pendingDrafts: [draft, ...pending.filter(({ requestId }) => requestId !== draft.requestId)],
    };
}
