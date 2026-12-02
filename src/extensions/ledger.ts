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

export function createLedgerTransactions(
    scope: () => string,
    read: () => BoardLedger,
    write: (update: LedgerWrite) => Promise<void>,
) {
    const enqueue = serialQueue();

    function captureScope() {
        const expected = scope();
        return () => {
            if (expected !== scope()) throw new Error("归档期间 Codex 账号已变更");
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
            requireScope();
            return result;
        });
    }

    function replace(update: (old: BoardLedger) => BoardLedger) {
        return change((old) => ({ next: update(old), result: undefined }));
    }

    return { captureScope, read, change, replace };
}
