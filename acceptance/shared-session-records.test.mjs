import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { promisify } from "node:util";
import { observeCloudRecord } from "../dist/extensions/lifecycle.js";
import { boardStorageChannels } from "../dist/runtime/board/storage.js";

const channel = "cloud-board-records";
const scope = "a".repeat(64);
const key = (suffix) =>
    JSON.stringify(["chatgpt", scope, `00000000-0000-4000-8000-00000000000${suffix}`]);
const run = promisify(execFile);
const execution = {
    key: '["turn","in_progress",[]]',
    turnId: "turn",
    at: 10,
    state: "in_progress",
    terminal: false,
    reason: "Running",
};

const activity = { turnId: "turn", replyAt: null, phase: execution };
const lifecycle = { kind: "observe", activity, since: 0, at: 20 };
const initial = observeCloudRecord(undefined, activity, 0, 20);
assert(initial);

if (process.argv[2] === "--commit") {
    const [, , , directory, id, note] = process.argv;
    const record = { ...initial, note };
    const write = boardStorageChannels(directory, "official").get(`codex-enhancer:${channel}`);
    try {
        write({ account: scope, id, expected: 0, record, lifecycle });
        process.stdout.write("committed");
    } catch (error) {
        process.stdout.write(error.message);
    }
} else {
    test("session commits arbitrate across processes and preserve unrelated execution records", async (context) => {
        const directory = await mkdtemp(join(tmpdir(), "enhancer-session-commit-"));
        context.after(() => rm(directory, { recursive: true, force: true }));
        const commit = async (id, note) =>
            (await run(process.execPath, [import.meta.filename, "--commit", directory, id, note]))
                .stdout;
        const lock = new DatabaseSync(join(directory, "cloud-records.json.lock.sqlite"));
        try {
            lock.exec("BEGIN IMMEDIATE");
            assert.match(await commit(key(1), "locked"), /locked/);
        } finally {
            lock.close();
        }
        const outcome = await Promise.all([
            commit(key(1), "first"),
            commit(key(1), "second"),
            commit(key(2), "keep"),
        ]);
        assert.equal(outcome[2], "committed");
        assert.equal(outcome.slice(0, 2).filter((result) => result === "committed").length, 1);
        assert.match(
            outcome.find((result) => result !== "committed"),
            /卡片已更新/,
        );
        const storage = boardStorageChannels(directory, "desktop");
        assert.equal(storage.has("codex-enhancer:board-title-result"), false);
        const read = storage.get(`codex-enhancer:${channel}`);
        assert.deepEqual(read(scope), {
            [key(1)]: {
                ...initial,
                note: outcome[0] === "committed" ? "first" : "second",
            },
            [key(2)]: { ...initial, note: "keep" },
        });
    });
}
