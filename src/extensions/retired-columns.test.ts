import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { defaultSessionSort } from "./column-sort.js";
import type { BoardLedger } from "./ledger.js";
import { createBoardLedgers } from "./records.js";

test("retired column preferences are inert and cannot be reintroduced by old writers", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "ledger-preferences-"));
    t.after(() => rmSync(dir, { recursive: true }));
    const file = join(dir, "ledger.json");
    const ledgers = createBoardLedgers(file);
    const raw = {
        batches: [],
        columnSorts: { todo: defaultSessionSort, completed: defaultSessionSort },
        recentReplyColumns: { todo: true },
    };
    writeFileSync(file, JSON.stringify({ owner: raw, other: raw }));
    const expected = ledgers.load("owner");
    assert.deepEqual(expected, { batches: [], columnSorts: {}, recentReplyColumns: {} });
    for (const state of ["todo", "completed", "to_archive", "unknown", "__proto__"]) {
        for (const injection of [
            { columnSorts: { [state]: defaultSessionSort } },
            { recentReplyColumns: { [state]: true as const } },
        ]) {
            const legacy: BoardLedger = { ...expected, ...injection };
            assert.equal(ledgers.save("owner", { expected, next: legacy }).committed, false);
            assert.equal(
                ledgers.save("owner", { expected: legacy, next: expected }).committed,
                false,
            );
        }
    }
    const next = {
        ...expected,
        columnSorts: { review: defaultSessionSort },
        recentReplyColumns: { review: true as const },
    };
    assert.deepEqual(ledgers.save("owner", { expected, next }), { committed: true, ledger: next });
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
        owner: {
            ...raw,
            columnSorts: { ...raw.columnSorts, ...next.columnSorts },
            recentReplyColumns: { todo: true, review: true },
        },
        other: raw,
    });
    assert.deepEqual(ledgers.load("owner"), next);
});
