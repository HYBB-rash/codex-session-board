import { serviceHostIssue } from "../i18n/wire/serviceHost.js";
import { serialQueue } from "../runtime/requests.js";
import type { ArchiveBatch, ArchiveMove, ArchiveRestore } from "./archive.js";
import type { SortPreference } from "./column-sort.js";
import type { DraftRecord } from "./drafts.js";

export interface BoardLedger {
    batches: ArchiveBatch[];
    columnSorts: Record<string, SortPreference>;
    recentReplyColumns?: Record<string, true>;
    pendingDrafts?: DraftRecord[];
    archiveMigrationEnabled?: boolean;
    archiveMoves?: Record<string, ArchiveMove>;
    archiveRestores?: Record<string, ArchiveRestore>;
}

export function emptyLedger(): BoardLedger {
    return { batches: [], columnSorts: {} };
}

export interface LedgerWrite {
    expected: BoardLedger;
    next: BoardLedger;
}

export interface LedgerReceipt {
    committed: boolean;
    ledger: BoardLedger;
}

const visitExpiredAfterCommit = Symbol("visit expired after ledger commit");

export function expiredLedgerReceipt() {
    return Object.assign(new Error(serviceHostIssue.account), { [visitExpiredAfterCommit]: true });
}

export function isExpiredLedgerReceipt(error: unknown): boolean {
    return error instanceof Error && visitExpiredAfterCommit in error;
}

export function createLedgerTransactions(
    scope: () => string,
    read: () => BoardLedger,
    write: (update: LedgerWrite) => Promise<void>,
    enqueue = serialQueue(),
) {
    function captureScope() {
        const expected = scope();
        return () => {
            if (expected !== scope()) throw new Error(serviceHostIssue.archiveAccount);
        };
    }

    async function change<Result>(
        transform: (old: BoardLedger) => { next: BoardLedger; result: Result },
    ) {
        const requireScope = captureScope();
        return enqueue(async () => {
            requireScope();
            const expected = read();
            const { next, result } = transform(expected);
            await write({ expected, next });
            try {
                requireScope();
            } catch (error) {
                if (next !== expected) throw expiredLedgerReceipt();
                throw error;
            }
            return result;
        });
    }

    function replace(update: (old: BoardLedger) => BoardLedger) {
        return change((old) => ({ next: update(old), result: undefined }));
    }

    return { captureScope, read, change, replace };
}
