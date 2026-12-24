import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { assertRemovalSafe } from "./protected-data.js";

test("explicit cleanup leaves archival receipts, preferences and outstanding migration links intact", (t) => {
    const root = mkdtempSync(join(tmpdir(), "protected-state-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const [name, data, issue = "protected"] of [
        ["retained/scopes/key/contents/manifest.json", "archive"],
        ["session-board/todo-cache.json", "[]"],
        ["session-board/ledger.json", '{"account":{"columnSorts":{"todo":{}}}}', "preferences"],
        ["session-board/ledger.json", '{"recentReplyColumns":{"todo":true}}', "preferences"],
        ["session-board/task-cache.json", '{"host":[{"pendingThread":"abc"}]}', "preferences"],
        ["another/migration-v1.json", "receipt"],
        ["worktrees/old/file.txt", "user changes"],
    ] as const) {
        const file = join(root, name);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, data);
        assert.throws(() => assertRemovalSafe(root), { issue });
        assert.equal(readFileSync(file, "utf8"), data);
        rmSync(file);
    }
    rmSync(join(root, "worktrees"), { recursive: true });
    writeFileSync(join(root, "session-board/ledger.json"), '{"ordinary":{"note":"todo"}}');
    assert.doesNotThrow(() => assertRemovalSafe(root));
});
