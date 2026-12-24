import type { CloudConversation } from "../../../extensions/cloud-directory.js";
import type {
    HistoryBatch,
    HistoryPageRequest,
} from "../../../extensions/desktop/cloud-history.js";
import { cloudWriteRetryDelayMs } from "../../../extensions/desktop/cloud-mutation.js";
import type { ThreadId } from "../../../extensions/desktop/identity.js";
import type { cloudCatalogueStore } from "./cloud-catalog-store.js";
import type { cloudWriteJournal } from "./cloud-write-journal.js";
import { cloudWriterActive } from "./cloud-write-owner.js";
import { type JournalWrite, matchesArchiveIdentity } from "./cloud-write-store.js";

type Journal = ReturnType<typeof cloudWriteJournal>;
type Catalogue = ReturnType<typeof cloudCatalogueStore>;

function knownRows(catalogue: Catalogue, scope: string) {
    const stored = catalogue.snapshot(scope);
    const excluded = new Set([...(stored?.conflicts ?? []), ...(stored?.withdrawn ?? [])]);
    return new Map(
        stored?.conversations.filter((row) => !excluded.has(row.id)).map((row) => [row.id, row]),
    );
}

export function previousClient(write: JournalWrite, startedAt: number | undefined) {
    if (!startedAt || !Number.isSafeInteger(startedAt)) return false;
    if (write.archive?.clientStartedAt !== undefined)
        return write.archive.clientStartedAt > 0 && startedAt > write.archive.clientStartedAt;
    if (!write.retryAt || !Number.isSafeInteger(write.retryAt)) return false;
    const issuedAt = write.retryAt - cloudWriteRetryDelayMs;
    return issuedAt > 0 && startedAt > issuedAt;
}

export function reconcileArchiveHistory(
    scope: string,
    journal: Journal,
    catalogue: Catalogue,
    startedAt: number | undefined,
    confirmed: (scope: string, row: CloudConversation, receipt: string) => unknown,
) {
    const writes = journal
        .pending(scope)
        .filter((w) => w.change.kind === "archive" && !cloudWriterActive(w.writer));
    if (!writes.length) return;
    const before = knownRows(catalogue, scope);
    const targets = new Map(writes.map((write) => [write.id, write]));
    const seen = new Map<ThreadId, CloudConversation>();
    function collect(page: Extract<HistoryPageRequest, { kind: "history" }>, batch: HistoryBatch) {
        for (const id of [...batch.conflicts, ...(batch.withdrawn ?? [])]) targets.delete(id);
        for (const row of batch.rows) {
            const write = targets.get(row.id);
            if (!write) continue;
            const matches =
                write.change.kind === "archive" && write.change.archived === row.archived;
            const complete =
                matches ||
                previousClient(write, startedAt) ||
                batch.finishedArchives?.includes(write.receipt);
            if (
                seen.has(row.id) ||
                page.archived !== row.archived ||
                !complete ||
                before.get(row.id)?.origin !== row.origin ||
                !matchesArchiveIdentity(write, row)
            )
                targets.delete(row.id);
            else seen.set(row.id, row);
        }
    }
    return (page: HistoryPageRequest, batch: HistoryBatch) => {
        if (page.kind !== "history" || !targets.size) return;
        collect(page, batch);
        if (!page.archived || batch.next !== null) return;
        for (const [id, write] of targets) {
            const row = seen.get(id);
            if (!row) continue;
            const settled = journal.settle(scope, write, () =>
                catalogue.confirmHistory(scope, row),
            );
            if (settled) confirmed(scope, settled, write.receipt);
        }
    };
}
