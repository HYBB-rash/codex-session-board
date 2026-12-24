import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { promisify } from "node:util";
import { observeCloudRecord } from "../dist/extensions/lifecycle.js";
import { serviceEditIssue } from "../dist/i18n/wire/serviceEdit.js";
import { storageIssue } from "../dist/i18n/wire/storage.js";
import { boardStorageChannels } from "../dist/runtime/board/authority/storage.js";

const channel = "cloud-board-records";
const projectChannel = "codex-enhancer:board-project-journal";
const scope = "a".repeat(64);
const key = (suffix) =>
    JSON.stringify(["chatgpt", scope, `00000000-0000-4000-8000-00000000000${suffix}`]);
const run = promisify(execFile);
function observation(turnId) {
    const phase = {
        key: JSON.stringify([turnId, "in_progress", []]),
        turnId,
        at: 10,
        state: "in_progress",
        terminal: false,
        reason: "Running",
    };
    const activity = { turnId, replyAt: null, phase };
    const record = observeCloudRecord(undefined, activity, 0);
    assert(record);
    return {
        record: { ...record, cloudOrigin: "tpp" },
        lifecycle: { kind: "observe", activity, since: 0 },
    };
}

function projectJournal(name) {
    return {
        revision: 1,
        bindings: [],
        intents: [
            {
                id: `create-${name}`,
                action: "create",
                hostId: "local",
                key: `local:${name}`,
                nativeBefore: null,
                targetBefore: null,
                after: { name, roots: [`/fixture/${name}`] },
            },
        ],
    };
}

if (process.argv[2] === "--commit") {
    const [, , , directory, id, turnId] = process.argv;
    const write = boardStorageChannels(directory, "official").get(`codex-enhancer:${channel}`);
    try {
        write({ account: scope, id, expected: 0, ...observation(turnId) });
        process.stdout.write("committed");
    } catch (error) {
        process.stdout.write(error.message);
    }
} else if (process.argv[2] === "--project-commit") {
    const [, , , directory, surface, account, name] = process.argv;
    const write = boardStorageChannels(directory, surface).get(projectChannel);
    try {
        write(account, projectJournal(name));
        process.stdout.write("committed");
    } catch (error) {
        process.stdout.write(error.message);
    }
} else {
    test("session commits arbitrate across processes and preserve unrelated execution records", async (context) => {
        const directory = await mkdtemp(join(tmpdir(), "enhancer-session-commit-"));
        context.after(() => rm(directory, { recursive: true, force: true }));
        const commit = async (id, turnId) =>
            (await run(process.execPath, [import.meta.filename, "--commit", directory, id, turnId]))
                .stdout;
        const lock = new DatabaseSync(join(directory, "cloud-records.json.lock.sqlite"));
        try {
            lock.exec("BEGIN IMMEDIATE");
            assert.match(await commit(key(1), "locked"), /locked/);
        } finally {
            lock.close();
        }
        const missingOrigin = observation("unbound");
        delete missingOrigin.record.cloudOrigin;
        const writer = boardStorageChannels(directory, "official").get(`codex-enhancer:${channel}`);
        for (const source of [{}, { cloudOrigin: null }, { cloudOrigin: "unsupported" }]) {
            const record = { ...missingOrigin.record, ...source };
            assert.throws(
                () => writer({ account: scope, id: key(1), expected: 0, ...missingOrigin, record }),
                { message: serviceEditIssue.transition },
            );
        }
        const outcome = await Promise.all([
            commit(key(1), "first"),
            commit(key(1), "second"),
            commit(key(2), "keep"),
        ]);
        assert.equal(outcome[2], "committed");
        assert.equal(outcome.slice(0, 2).filter((result) => result === "committed").length, 1);
        assert.equal(
            outcome.find((result) => result !== "committed"),
            storageIssue.card,
        );
        const storage = boardStorageChannels(directory, "desktop");
        assert.equal(storage.has("codex-enhancer:board-title-result"), false);
        const read = storage.get(`codex-enhancer:${channel}`);
        assert.deepEqual(read(scope), {
            [key(1)]: observation(outcome[0] === "committed" ? "first" : "second").record,
            [key(2)]: observation("keep").record,
        });
    });

    test("project intents arbitrate across processes and preserve other accounts", async (context) => {
        const directory = await mkdtemp(join(tmpdir(), "enhancer-project-commit-"));
        context.after(() => rm(directory, { recursive: true, force: true }));
        const account = JSON.stringify(["account", "first"]);
        const other = JSON.stringify(["account", "other"]);
        const official = process.platform === "linux" ? "official" : "desktop";
        const commit = async (surface, account, name) =>
            (
                await run(process.execPath, [
                    import.meta.filename,
                    "--project-commit",
                    directory,
                    surface,
                    account,
                    name,
                ])
            ).stdout;
        const lock = new DatabaseSync(join(directory, "project-journal.json.lock.sqlite"));
        try {
            lock.exec("BEGIN IMMEDIATE");
            assert.match(await commit("desktop", account, "locked"), /locked/);
        } finally {
            lock.close();
        }
        const [first, second, separate] = await Promise.all([
            commit("desktop", account, "first"),
            commit(official, account, "second"),
            commit(official, other, "other"),
        ]);
        assert.equal(separate, "committed");
        assert.equal([first, second].filter((result) => result === "committed").length, 1);
        assert.equal(first === "committed" ? second : first, storageIssue.project);
        const read = boardStorageChannels(directory, "desktop").get(projectChannel);
        assert.deepEqual(read(account), projectJournal(first === "committed" ? "first" : "second"));
        assert.deepEqual(read(other), projectJournal("other"));
    });
}
