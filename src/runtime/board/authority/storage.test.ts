import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { observeCloudRecord } from "../../../extensions/lifecycle.js";
import { readSettings } from "../../../extensions/settings.js";
import { serviceEditIssue } from "../../../i18n/wire/serviceEdit.js";
import { serviceHostIssue } from "../../../i18n/wire/serviceHost.js";
import { storageIssue } from "../../../i18n/wire/storage.js";
import {
    boardStorageChannels,
    boardStorageForWindow,
    cloudWorkspaceScope,
    saveCloudWorkspace,
} from "./storage.js";

test("a new ordinary storage channel requires the current Codex account by default", async () => {
    const key = JSON.stringify(["account", "user"]);
    const channel = "codex-enhancer:additional-storage";
    const calls: unknown[] = [];
    const channels = new Map([[channel, (input: unknown) => calls.push(input)]]);
    const access = boardStorageForWindow(channels, async () =>
        assert.fail("Unexpected cloud access"),
    );
    const run = access.get(channel);
    assert(run);
    await assert.rejects(
        run(async () => ({ accountId: "other", userId: "user" }), key),
        { message: serviceHostIssue.account },
    );
    assert.deepEqual(calls, []);
    await run(async () => ({ accountId: "account", userId: "user" }), key);
    assert.deepEqual(calls, [key]);
});

test("the project journal can commit through the storage worker without in-process SQLite", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "project-journal-worker-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const builtin = process.getBuiltinModule.bind(process);
    t.mock.method(process, "getBuiltinModule", (name: string) =>
        name === "node:sqlite" ? undefined : builtin(name),
    );
    const project = boardStorageChannels(directory, "desktop").get(
        "codex-enhancer:board-project-journal",
    );
    assert(project);
    const account = JSON.stringify(["account", "user"]);
    const journal = { revision: 1, bindings: [], intents: [] };
    assert.equal(project(account, journal), null);
    assert.deepEqual(project(account), journal);
});

test("a new board starts with the host ledger on either desktop surface", (t) => {
    const root = mkdtempSync(join(tmpdir(), "new-session-board-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const account = JSON.stringify(["account", "user"]);
    for (const surface of ["desktop", "official"] as const) {
        const directory = join(root, surface, "session-board");
        const channel = boardStorageChannels(directory, surface).get("codex-enhancer:board-config");
        assert.equal(readSettings(channel?.(account)).taskState, "host");
        const file = join(directory, "config.json");
        const saved = JSON.parse(readFileSync(file, "utf8"));
        assert.deepEqual(saved, { taskState: "host" });
        writeFileSync(file, '{"taskState":"migration"}');
        const restarted = boardStorageChannels(directory, surface).get(
            "codex-enhancer:board-config",
        );
        assert.equal(readSettings(restarted?.(account)).taskState, "migration");
    }
});

test("starting a known board leaves its legacy storage and configuration in place", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "existing-session-board-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const account = JSON.stringify(["account", "user"]);
    const cache = join(directory, "session-board");
    mkdirSync(cache);
    const settings = () =>
        boardStorageChannels(cache, "official").get("codex-enhancer:board-config")?.(account);
    assert.equal(readSettings(settings()).taskState, "migration");
    const config = join(cache, "config.json");
    assert.equal(existsSync(config), false);
    const legacy = '{"mode":"legacy","port":6000}';
    writeFileSync(config, legacy);
    assert.equal(readSettings(settings()).mode, "four");
    assert.equal(readSettings(settings()).taskState, "migration");
    assert.equal(readFileSync(config, "utf8"), legacy);
});

test("desktop cloud preferences are per workspace and override the legacy pilot list", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "cloud-workspace-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const first = JSON.stringify(["workspace-one", "same-user"]);
    const second = JSON.stringify(["workspace-two", "same-user"]);
    const firstScope = cloudWorkspaceScope(first);
    const secondScope = cloudWorkspaceScope(second);
    const config = JSON.stringify({ cloudSessionScopes: [firstScope], recentResults: true });
    const setting = (account: string) =>
        readSettings(
            boardStorageChannels(directory, "desktop").get("codex-enhancer:board-config")?.(
                account,
            ),
        );
    writeFileSync(join(directory, "config.json"), config);
    assert(setting(first).cloudSessionScopes?.includes(firstScope));
    assert.equal(setting(second).cloudSessionScopes?.includes(secondScope), false);
    saveCloudWorkspace(directory, firstScope, false);
    saveCloudWorkspace(directory, secondScope, true);
    assert.equal(setting(first).cloudSessionScopes?.includes(firstScope), false);
    assert(setting(second).cloudSessionScopes?.includes(secondScope));
    assert(setting(first).recentResults);
    saveCloudWorkspace(directory, firstScope, true);
    assert(setting(first).cloudSessionScopes?.includes(firstScope));
    assert(setting(second).cloudSessionScopes?.includes(secondScope));
    assert.equal(readFileSync(join(directory, "config.json"), "utf8"), config);
});

for (const surface of ["desktop", "official"] as const) {
    test(`${surface} notifies only after a cloud record is stored`, (t) => {
        const directory = mkdtempSync(join(tmpdir(), "cloud-record-notice-"));
        t.after(() => rmSync(directory, { recursive: true, force: true }));
        const account = cloudWorkspaceScope(JSON.stringify(["workspace", "user"]));
        const thread = "00000000-0000-4000-8000-000000000001";
        const id = JSON.stringify(["chatgpt", account, thread]);
        const channel = "codex-enhancer:cloud-board-records";
        const reopened = boardStorageChannels(directory, surface).get(channel);
        const observed: unknown[] = [];
        const records = boardStorageChannels(directory, surface, () =>
            observed.push(reopened?.(account)),
        ).get(channel);
        assert(records);
        assert.deepEqual(records(account), {});
        const record = { note: "Saved", version: 1, inputVersion: 0, cloudOrigin: "tpp" };
        const write = { account, id, expected: 0, record };
        const wrongWorkspace = JSON.stringify(["chatgpt", "f".repeat(64), thread]);
        assert.throws(() => records({ ...write, id: wrongWorkspace }), {
            message: storageIssue.cloudRecord,
        });
        assert.throws(() => records({ ...write, record: { ...record, cloudOrigin: null } }), {
            message: serviceEditIssue.transition,
        });
        assert.throws(() => records({ ...write, record: { ...record, state: "blocked" } }), {
            message: serviceEditIssue.transition,
        });
        assert.throws(() => records({ ...write, record: { ...record, decision: "defer" } }), {
            message: serviceEditIssue.transition,
        });
        assert.deepEqual(records(account), {});
        assert.deepEqual(observed, []);
        records(write);
        assert.throws(() => records(write), { message: storageIssue.card });
        assert.deepEqual(records(account), { [id]: record });
        assert.deepEqual(observed, [{ [id]: record }]);
    });
}

test("cloud storage derives execution at the current revision and rejects a raw projection", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "cloud-record-causality-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const account = "a".repeat(64);
    const id = JSON.stringify(["chatgpt", account, "00000000-0000-4000-8000-000000000001"]);
    const records = boardStorageChannels(directory, "official").get(
        "codex-enhancer:cloud-board-records",
    );
    assert(records);
    const activity = {
        turnId: "turn",
        replyAt: null,
        phase: {
            key: '["turn","in_progress",[]]',
            turnId: "turn",
            state: "in_progress",
            terminal: false,
            at: 10,
            reason: "running",
        },
    } as const;
    const record = observeCloudRecord(undefined, activity, 0);
    assert(record);
    record.cloudOrigin = "tpp";
    const write = { account, id, expected: 0, record };
    assert.throws(() => records(write), { message: serviceEditIssue.transition });
    assert.throws(() => records({ ...write, lifecycle: { kind: "observe" } }), {
        message: serviceEditIssue.transition,
    });
    const lifecycle = { kind: "observe", activity, since: 0 };
    assert.throws(
        () => records({ ...write, lifecycle, record: { ...record, execution: undefined } }),
        { message: serviceEditIssue.transition },
    );
    records({ ...write, lifecycle });
    assert.throws(() => records({ ...write, lifecycle }), { message: storageIssue.card });
    assert.deepEqual(records(account), { [id]: record });
});

test("cloud storage preserves old placement on a note edit and refuses a new raw placement", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "cloud-record-legacy-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const account = "a".repeat(64);
    const id = JSON.stringify(["chatgpt", account, "00000000-0000-4000-8000-000000000001"]);
    const old = {
        note: "Saved",
        cloudOrigin: "tpp",
        state: "to_archive",
        version: 3,
        inputVersion: 1,
        manual: true,
    };
    writeFileSync(
        join(directory, "cloud-records.json"),
        JSON.stringify({ [account]: { [id]: old } }),
    );
    const records = boardStorageChannels(directory, "official").get(
        "codex-enhancer:cloud-board-records",
    );
    assert(records);
    const record = {
        legacyPlacement: "review",
        inputVersion: 1,
        manual: true,
        version: 4,
        cloudOrigin: "tpp",
        note: "New note",
    };
    const write = { account, id, expected: 3, record };
    assert.throws(() => records({ ...write, record: { ...record, legacyPlacement: "blocked" } }), {
        message: serviceEditIssue.transition,
    });
    assert.throws(() => records({ ...write, record: { ...record, legacyPlacement: undefined } }), {
        message: serviceEditIssue.transition,
    });
    records(write);
    assert.deepEqual(records(account), { [id]: record });
});

test("compatibility storage rejects newly assigned lifecycle facts and title targets", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "local-record-boundary-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const account = JSON.stringify(["account", "user"]);
    const id = "00000000-0000-4000-8000-000000000001";
    const records = boardStorageChannels(directory, "desktop").get("codex-enhancer:board-records");
    assert(records);
    const record = { note: "Keep", version: 1, inputVersion: 0 };
    const write = { account, id, expected: 0 };
    for (const invalid of [
        { legacyPlacement: "blocked" },
        { decision: "defer" },
        { title: { state: "review" } },
        {
            execution: {
                key: "claimed",
                turnId: "turn",
                state: "blocked",
                at: 1,
                terminal: false,
                reason: "claimed",
            },
        },
    ]) {
        assert.throws(() => records({ ...write, record: { ...record, ...invalid } }), {
            message: storageIssue.legacy,
        });
        assert.deepEqual(records(account), { records: {}, legacyCachedCards: [] });
    }
    assert.throws(() => records({ ...write, record }), { message: storageIssue.legacy });
    assert.deepEqual(records(account), { records: {}, legacyCachedCards: [] });
});
