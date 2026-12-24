import type { CloudConversation } from "../../../extensions/cloud-directory.js";
import type { CloudCommand } from "../../../extensions/desktop/cloud.js";
import { desktopWorldSource } from "../../../extensions/desktop/world-source.js";
import { object } from "../../../object.js";
import type { createCloudCatalogRefresh } from "../cloud-catalog-refresh.js";
import { previousClient } from "./cloud-archive-sync.js";
import type { cloudCatalogueStore } from "./cloud-catalog-store.js";
import type { cloudWriteJournal } from "./cloud-write-journal.js";
import { cloudWriterActive } from "./cloud-write-owner.js";
import { matchesArchiveIdentity } from "./cloud-write-store.js";

type Read = Extract<CloudCommand, { action: "read" }>;
type Budget = { count: number; next: number };
const retryDelays = [60_000, 300_000, Infinity];

export function createArchiveReadbacks(
    journal: ReturnType<typeof cloudWriteJournal>,
    catalogue: ReturnType<typeof cloudCatalogueStore>,
    refresh: ReturnType<typeof createCloudCatalogRefresh>,
    confirmed: (scope: string, row: CloudConversation, receipt: string) => unknown,
    startedAt?: number,
) {
    const attempts = new Map<string, Map<string, Budget>>();
    const reading = new Set<string>();

    function reserve(scope: string, receipt: string, pending: { receipt: string }[]) {
        const budgets = attempts.get(scope) ?? new Map<string, Budget>();
        const live = new Set(pending.map((item) => item.receipt));
        for (const key of budgets.keys()) if (!live.has(key)) budgets.delete(key);
        attempts.set(scope, budgets);
        const budget = budgets.get(receipt) ?? { count: 0, next: 0 };
        const delay = retryDelays[budget.count];
        if (delay === undefined || budget.next > Date.now()) return false;
        budgets.set(receipt, { count: budget.count + 1, next: Date.now() + delay });
        return true;
    }

    function target(scope: string, { id, expectedOrigin }: Read, receipt: string) {
        if (reading.has(scope)) return;
        const pending = journal.pending(scope);
        const write = pending.find((item) => item.id === id && item.receipt === receipt);
        if (
            !write ||
            write.change.kind !== "archive" ||
            cloudWriterActive(write.writer) ||
            Date.now() < (write.retryAt ?? 0)
        )
            return;
        const snapshot = catalogue.snapshot(scope);
        const before = snapshot?.conversations.find((row) => row.id === id);
        if (
            !before ||
            before.origin !== "tpp" ||
            (expectedOrigin && expectedOrigin !== before.origin) ||
            snapshot?.withdrawn?.includes(id) ||
            snapshot?.conflicts?.includes(id) ||
            !matchesArchiveIdentity(write, before) ||
            !reserve(scope, receipt, pending)
        )
            return;
        return { write, change: write.change, before, origin: before.origin } as const;
    }

    async function check(
        scope: string,
        request: Read,
        receipt: string,
        execute: (script: string) => Promise<unknown>,
        current: () => void,
    ) {
        current();
        const selected = target(scope, request, receipt);
        if (!selected) return;
        const { accountId, userId, id } = request;
        const { before, origin, write, change } = selected;
        const script = desktopWorldSource({
            kind: "cloud",
            action: "archive-fact",
            accountId,
            userId,
            id,
            receipt,
            origin,
        });
        reading.add(scope);
        try {
            const value = await refresh.detail(scope, () => execute(script), current);
            current();
            const result = object<"row" | "receipt" | "finished">(value);
            const row = result?.row as CloudConversation | undefined;
            if (
                result?.receipt !== receipt ||
                !row ||
                row.origin !== before.origin ||
                !matchesArchiveIdentity(write, row) ||
                (row.updatedAt ?? 0) < (before.updatedAt ?? 0)
            )
                return;
            if (
                row.archived !== change.archived &&
                result.finished !== true &&
                !previousClient(write, startedAt)
            )
                return;
            const observed = { ...change, archived: row.archived };
            const saved = journal.settle(scope, write, () =>
                catalogue.confirm(scope, id, row, observed, before),
            );
            if (saved) confirmed(scope, saved, receipt);
        } finally {
            reading.delete(scope);
        }
    }
    return check;
}
