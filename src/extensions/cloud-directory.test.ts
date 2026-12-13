import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudHistoryWindow } from "./cloud-directory.js";

const active = { id: "00000000-0000-4000-8000-000000000001", title: "Chat", is_archived: false };
test("a rolling history read restarts when the history shrinks past the requested page", () => {
    const page = { offset: 100, limit: 100, total: 99, items: [] };
    assert.deepEqual(cloudHistoryWindow(page, true, 100), { rows: [], nextOffset: null });
    assert.throws(() => cloudHistoryWindow({ ...page, total: 101 }, true, 100), /分页不完整/);
    assert.throws(
        () => cloudHistoryWindow({ offset: 0, limit: 100, total: 1, items: [active] }, true, 0),
        /归档状态冲突/,
    );
});
