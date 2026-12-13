import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { CloudActivity, CloudRecordEvidence } from "../../extensions/cloud-activity.js";
import type { CloudConversation } from "../../extensions/cloud-directory.js";
import { accountKey, encodeCloudCardId, isThreadId } from "../../extensions/desktop/identity.js";
import { observeCloudRecord } from "../../extensions/lifecycle.js";
import { cloudCatalogueStore } from "../../runtime/board/authority/cloud-catalog-store.js";
import type { PendingCloudWrite } from "../../runtime/board/authority/cloud-write-journal.js";
import { cloudWorkspaceScope } from "../../runtime/board/authority/storage.js";
import type { CloudCatalogRefresh } from "../../runtime/board/cloud-catalog-refresh.js";
import { cloudConfirmationChannel } from "../../runtime/board/cloud-confirmation.js";
import type { CdpConnection } from "./attach.js";
import { invokeOfficialBoard, officialBoardChannels } from "./board.js";

const account = { accountId: "cloud-workspace", userId: "user" };
const scope = cloudWorkspaceScope(accountKey(account));
const boardId = thread("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
const desktop = "codex-enhancer:board-desktop";
const workspace = "codex-enhancer:cloud-workspace";
const records = "codex-enhancer:cloud-board-records";
const pending = "codex-enhancer:cloud-pending-writes";
const catalogue = "codex-enhancer:cloud-catalogue";
const readDirectory = "codex-enhancer:cloud-directory";

function thread(id: string) {
    assert(isThreadId(id));
    return id;
}

function deferred<Value>() {
    let resolve!: (value: Value) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<Value>((accept, decline) => {
        resolve = accept;
        reject = decline;
    });
    return { promise, resolve, reject };
}

function fixture(directory: string, channels = officialBoardChannels(directory)) {
    const native: unknown[] = [];
    let calls = 0;
    const connection: CdpConnection = {
        async call(method, params) {
            assert.equal(method, "Runtime.evaluate");
            assert.match(String((params as { expression: string }).expression), /fixtureBinding/);
            assert(native.length > 0, "unexpected call into App");
            calls++;
            return { result: { result: { value: await native.shift() } } };
        },
        onEvent: () => () => {},
        close() {},
    };
    const page = { connection, binding: "fixtureBinding" };
    return {
        calls: () => calls,
        native,
        request: (channel: string, ...args: unknown[]) =>
            invokeOfficialBoard(page, channels, channel, args),
    };
}

const runningObservation = {
    turnId: boardId,
    replyAt: null,
    phase: {
        key: JSON.stringify([boardId, "in_progress", []]),
        turnId: boardId,
        state: "in_progress",
        terminal: false,
        at: 100,
        reason: "running",
    },
} as const;
const enableCloud = { accountScope: scope, enabled: true };

function executionWrite(proof?: CloudRecordEvidence) {
    const since = proof?.since ?? 0;
    const record = observeCloudRecord(undefined, runningObservation, since);
    assert(record);
    return {
        account: scope,
        id: encodeCloudCardId(scope, boardId),
        expected: 0,
        record,
        evidence: proof?.id,
        lifecycle: { kind: "observe", activity: runningObservation, since },
    };
}

test("a cloud execution commit uses only its current App observation and cannot change the note", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-verified-record-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const channels = officialBoardChannels(directory);
    const first = fixture(directory, channels);
    const other = fixture(directory, channels);
    const row = {
        id: boardId,
        title: "Native",
        origin: null,
        archived: false,
        activity: runningObservation,
    };
    const read = { ...account, kind: "cloud", action: "read", id: boardId, evidence: true };
    first.native.push(account, account, account, row, row);
    await first.request(workspace, enableCloud);
    await assert.rejects(first.request(records, executionWrite()), /原生.*证据/);
    assert.deepEqual(await first.request(records, scope), {});
    const stale = (await first.request(desktop, read)) as CloudConversation;
    const latest = (await first.request(desktop, read)) as CloudConversation;
    assert(stale.recordEvidence && latest.recordEvidence);
    const update = executionWrite(latest.recordEvidence);
    other.native.push(account);
    await assert.rejects(other.request(records, update), /原生.*证据/);
    first.native.push(account, account, account, account, account);
    await assert.rejects(
        first.request(records, executionWrite(stale.recordEvidence)),
        /原生.*证据/,
    );
    await assert.rejects(
        first.request(records, { ...update, record: { ...update.record, note: "Side effect" } }),
        /生命周期/,
    );
    await first.request(records, update);
    await assert.rejects(first.request(records, update), /原生.*证据/);
    assert.deepEqual(await first.request(records, scope), { [update.id]: update.record });
});

for (const action of ["loaded-activity", "submitted-activity"] as const) {
    test(`a native ${action} result can commit its observed phase`, async (t) => {
        const directory = mkdtempSync(join(tmpdir(), "official-cloud-loaded-evidence-"));
        t.after(() => rmSync(directory, { recursive: true, force: true }));
        const { native, request } = fixture(directory);
        native.push(account, runningObservation, account, account);
        await request(workspace, enableCloud);
        const result = (await request(desktop, {
            ...account,
            kind: "cloud",
            action,
            id: boardId,
            hint: { turnId: boardId, terminal: false },
            draftId: `local-chatgpt:${boardId}`,
        })) as CloudActivity;
        assert(result.recordEvidence);
        const update = executionWrite(result.recordEvidence);
        await request(records, update);
        assert.deepEqual(await request(records, scope), { [update.id]: update.record });
    });
}

test("the official ledger accepts ordinary reads and writes only for the current Codex account", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "official-codex-ledger-owner-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const { native, request } = fixture(directory);
    const channel = "codex-enhancer:board-ledger";
    const key = accountKey(account);
    const own = { batches: [], columnSorts: {} };
    const update = {
        expected: own,
        next: {
            ...own,
            columnSorts: { review: { field: "updated_at", direction: "desc", version: 1 } },
        },
    };
    const other = { ...account, userId: "another-user" };
    native.push(other, other);
    await assert.rejects(request(channel, key), /账号已变更/);
    await assert.rejects(request(channel, key, update), /账号已变更/);
    native.push(account, account);
    assert.deepEqual(await request(channel, key), own);
    assert.deepEqual(await request(channel, key, update), { committed: true, ledger: update.next });
});

test("the official session record requires the native account for both request shapes", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "official-codex-record-owner-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const { native, request } = fixture(directory);
    const channel = "codex-enhancer:board-records";
    const key = accountKey(account);
    const other = { ...account, userId: "another-user" };
    const original = { note: "Current note", version: 1, inputVersion: 0 };
    const update = { account: key, id: boardId, expected: 0, record: original };
    native.push(account);
    await request(channel, update);
    native.push(other, other);
    await assert.rejects(request(channel, key), /账号已变更/);
    await assert.rejects(
        request(channel, {
            ...update,
            expected: 1,
            record: { ...original, note: "Old window", version: 2 },
        }),
        /账号已变更/,
    );
    native.push(account);
    assert.deepEqual(await request(channel, key), {
        records: { [boardId]: original },
        legacyCachedCards: [],
    });
});

for (const [channel, initial, replacement] of [
    ["task-cache", [{ id: boardId }], []],
    ["todo-cache", [{ id: boardId }], []],
    ...(process.platform === "linux"
        ? [
              [
                  "board-project-journal",
                  { revision: 1, bindings: [], intents: [] },
                  { revision: 2, bindings: [], intents: [] },
              ],
          ]
        : []),
] as const) {
    test(`the official ${channel} belongs to the current Codex account`, async (t) => {
        const directory = mkdtempSync(join(tmpdir(), "official-codex-storage-owner-"));
        t.after(() => rmSync(directory, { recursive: true, force: true }));
        const { native, request } = fixture(directory);
        const storage = `codex-enhancer:${channel}`;
        const key = accountKey(account);
        const other = { ...account, userId: "another-user" };
        native.push(account);
        await request(storage, key, initial);
        native.push(other, other);
        await assert.rejects(request(storage, key), /账号已变更/);
        await assert.rejects(request(storage, key, replacement), /账号已变更/);
        native.push(account);
        assert.deepEqual(await request(storage, key), initial);
    });
}

test("the official settings require an available current Codex account", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "official-codex-config-owner-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const { native, request } = fixture(join(directory, "session-board"));
    const channel = "codex-enhancer:board-config";
    const key = accountKey(account);
    native.push(null, { ...account, userId: "another-user" }, account);
    await assert.rejects(request(channel, key), /账号不可用/);
    await assert.rejects(request(channel, key), /账号已变更/);
    assert.equal(((await request(channel, key)) as { taskState: string }).taskState, "host");
});

test("a retired Codex visit can release only its original archive or restore reservation", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "official-codex-ledger-settlement-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const { native, request } = fixture(directory);
    const channel = "codex-enhancer:board-ledger";
    const settle = "codex-enhancer:board-ledger-settlement";
    const key = accountKey(account);
    const batchId = crypto.randomUUID();
    const attemptId = crypto.randomUUID();
    const pending = {
        id: boardId,
        title: "Archived session",
        status: "pending",
        version: 2,
        inputVersion: 1,
        sectionVersion: null,
        checkedAt: 10,
    };
    const current = {
        columnSorts: { review: { field: "updated_at", direction: "asc", version: 1 } },
        batches: [{ id: batchId, single: true, items: [pending], createdAt: 10, finishedAt: null }],
        archiveRestores: {
            [boardId]: { state: "deferred", sent: true, attemptId, preservePlacement: true },
        },
    };
    native.push(account);
    await request(channel, key, { expected: { batches: [], columnSorts: {} }, next: current });
    const reject = { kind: "archive", batchId, pending, status: "rejected", reason: "visit ended" };
    await request(settle, key, { ...reject, pending: { ...pending, checkedAt: 9 } });
    await request(settle, key, { kind: "restore", id: boardId, attemptId: crypto.randomUUID() });
    await assert.rejects(request(settle, key, { ...reject, status: "verified" }), /无效的归档结清/);
    native.push(account);
    assert.deepEqual(await request(channel, key), current);
    await request(settle, key, reject);
    await request(settle, key, { kind: "restore", id: boardId, attemptId });
    await request(settle, key, reject);
    native.push(account);
    const saved = (await request(channel, key)) as typeof current;
    assert.equal(saved.batches[0]?.items[0]?.status, "rejected");
    assert.deepEqual(saved.archiveRestores, { [boardId]: { state: "deferred" } });
    assert.deepEqual(saved.columnSorts, current.columnSorts);
});

test("official windows share both catalogue reads and a recent result, while manual refresh reads again", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1000 });
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-shared-directory-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const channels = officialBoardChannels(directory);
    const first = fixture(directory, channels);
    const second = fixture(directory, channels);
    const rows = { conversations: [], projects: [], issues: [], conflicts: [] };
    first.native.push(account);
    await first.request(workspace, { accountScope: scope, enabled: true });
    const pass = deferred<typeof rows>();
    first.native.push(account, pass.promise, rows, account);
    const scanning = first.request(readDirectory, scope, false);
    await t.waitFor(() => assert.equal(first.calls(), 3));
    second.native.push(account, account);
    const forwarded = second.request(readDirectory, scope, false);
    await t.waitFor(() => assert.equal(second.calls(), 1));
    pass.resolve(rows);
    const result = (await scanning) as CloudCatalogRefresh;
    assert.deepEqual(await forwarded, result);
    assert.equal(first.calls(), 5);
    assert.equal(second.calls(), 2);

    second.native.push(account, account);
    assert.deepEqual(await second.request(readDirectory, scope, false), result);
    assert.equal(second.calls(), 4);
    t.mock.timers.tick(5000);
    second.native.push(account, rows, { ...rows, rateLimited: true }, account);
    const limited = (await second.request(readDirectory, scope, true)) as CloudCatalogRefresh;
    assert.equal(limited.catalog.complete, false);
    assert.equal(cloudCatalogueStore(directory).snapshot(scope)?.checkedAt, 1000);
    assert.equal(second.calls(), 8);
    first.native.push(account, account);
    const skipped = (await first.request(readDirectory, scope, true)) as CloudCatalogRefresh;
    assert.equal(skipped.pausedUntil, limited.pausedUntil);
    await assert.rejects(
        first.request(desktop, {
            ...account,
            kind: "cloud",
            action: "read",
            id: "00000000-0000-4000-8000-000000000023",
            observe: true,
        }),
        new RegExp(`rate limited.*${limited.pausedUntil}`),
    );
    assert.equal(first.calls(), 7);
});

test("a cloud detail rate limit pauses other windows and the catalogue until one shared deadline", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1000000 });
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-shared-read-limit-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const channels = officialBoardChannels(directory);
    const first = fixture(directory, channels);
    const second = fixture(directory, channels);
    const other = { ...account, accountId: "different-workspace" };
    const otherScope = cloudWorkspaceScope(accountKey(other));
    const id = "00000000-0000-4000-8000-000000000023";
    const read = { ...account, kind: "cloud", action: "read", id, observe: true };
    const head = { ...account, kind: "cloud", action: "history", archived: false, offset: 0 };
    first.native.push(account);
    await first.request(workspace, { accountScope: scope, enabled: true });
    second.native.push(other);
    await second.request(workspace, { accountScope: otherScope, enabled: true });

    const response = deferred<unknown>();
    first.native.push(response.promise);
    const appLimited = assert.rejects(first.request(desktop, read), /429/);
    response.reject(new Error("HTTP 429"));
    await appLimited;

    t.mock.timers.tick(20000);
    await assert.rejects(second.request(desktop, read), /rate limited.*1060000/);
    await assert.rejects(second.request(desktop, head), /rate limited.*1060000/);
    assert.equal(second.calls(), 1, "paused reads reached the App");
    second.native.push(account, account);
    const held = (await second.request(readDirectory, scope, true)) as CloudCatalogRefresh;
    assert.equal(held.pausedUntil, 1060000);
    assert.equal(held.catalog.complete, false);
    assert.equal(second.calls(), 3, "only identity verification should reach the App");

    second.native.push({ id });
    assert.deepEqual(await second.request(desktop, { ...read, ...other }), { id });
    t.mock.timers.tick(40000);
    second.native.push({ id });
    assert.deepEqual(await second.request(desktop, read), { id });
    assert.equal(second.calls(), 5);
});

test("official windows share only in-flight observations of the same cloud conversation", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-exact-read-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const channels = officialBoardChannels(directory);
    const first = fixture(directory, channels);
    const second = fixture(directory, channels);
    const changedWindow = fixture(directory, channels);
    const id = "00000000-0000-4000-8000-000000000026";
    const otherId = "00000000-0000-4000-8000-000000000027";
    const observation = { ...account, kind: "cloud", action: "read", id, observe: true };
    const row = { id, title: "confirmed snapshot" };
    const pending = deferred<typeof row>();
    first.native.push(account, pending.promise);
    await first.request(workspace, { accountScope: scope, enabled: true });
    const initial = first.request(desktop, observation);
    const shared = second.request(desktop, observation);
    void shared.catch(() => {});
    changedWindow.native.push({ ...account, userId: "other-user" });
    const rejected = assert.rejects(changedWindow.request(desktop, observation), /工作区已变更/);
    assert.equal(second.calls(), 0);
    assert.equal(changedWindow.calls(), 0);

    second.native.push({ id: otherId }, { ...row, title: "interactive read" });
    assert.deepEqual(await second.request(desktop, { ...observation, id: otherId }), {
        id: otherId,
    });
    assert.deepEqual(await second.request(desktop, { ...observation, observe: undefined }), {
        ...row,
        title: "interactive read",
    });
    second.native.push(account);
    pending.resolve(row);
    assert.deepEqual(await initial, row);
    assert.deepEqual(await shared, row);
    await rejected;
    assert.equal(changedWindow.calls(), 1, "only the receiver's identity should be checked");
    assert.equal(first.calls(), 2);
    assert.equal(second.calls(), 3);

    second.native.push({ ...row, title: "newer snapshot" });
    assert.deepEqual(await second.request(desktop, observation), {
        ...row,
        title: "newer snapshot",
    });
    assert.equal(second.calls(), 4, "the completed observation must not be reused");
});

test("a remaining App window can take over a failed scan and cannot reuse it across identities", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-directory-owner-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const channels = officialBoardChannels(directory);
    const first = fixture(directory, channels);
    const second = fixture(directory, channels);
    const rows = { conversations: [], projects: [], issues: [], conflicts: [] };
    first.native.push(account);
    await first.request(workspace, { accountScope: scope, enabled: true });
    const pass = deferred<typeof rows>();
    first.native.push(account, pass.promise);
    const scanning = assert.rejects(first.request(readDirectory, scope, false), /closed/);
    await t.waitFor(() => assert.equal(first.calls(), 3));
    second.native.push(account, rows, rows, account);
    const forwarded = second.request(readDirectory, scope, false);
    await t.waitFor(() => assert.equal(second.calls(), 1));
    pass.reject(new Error("Window closed"));
    await scanning;
    await forwarded;
    assert.equal(second.calls(), 4);

    second.native.push(account, { ...account, userId: "another-user" });
    await assert.rejects(second.request(readDirectory, scope, false), /工作区已变更/);
    second.native.push(account);
    await second.request(workspace, { accountScope: scope, enabled: false });
    second.native.push(account);
    await assert.rejects(second.request(readDirectory, scope, false), /已停用/);
});

test("official windows share the active first page only after checking each receiving workspace", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-shared-head-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const channels = officialBoardChannels(directory);
    const first = fixture(directory, channels);
    const second = fixture(directory, channels);
    const read = { ...account, kind: "cloud", action: "history", archived: false, offset: 0 };
    const page = { rows: [], nextOffset: null };
    first.native.push(account);
    await first.request(workspace, { accountScope: scope, enabled: true });
    const reading = deferred<typeof page>();
    first.native.push(reading.promise);
    const firstPage = first.request(desktop, read);
    const secondPage = second.request(desktop, read);
    assert.equal(first.calls(), 2);
    assert.equal(second.calls(), 0);
    second.native.push(account);
    reading.resolve(page);
    assert.deepEqual(await firstPage, page);
    assert.deepEqual(await secondPage, page);
    assert.equal(second.calls(), 1);

    second.native.push({ ...account, userId: "another-user" });
    await assert.rejects(second.request(desktop, read), /工作区已变更/);
    second.native.push(page);
    assert.deepEqual(await second.request(desktop, { ...read, archived: true }), page);
    assert.equal(first.calls(), 2);

    const verification = deferred<typeof account>();
    second.native.push(verification.promise);
    const stale = assert.rejects(second.request(desktop, read), /设置已变更/);
    first.native.push(account, account);
    await first.request(workspace, { accountScope: scope, enabled: false });
    await first.request(workspace, { accountScope: scope, enabled: true });
    verification.resolve(account);
    await stale;
    first.native.push(page);
    assert.deepEqual(await first.request(desktop, read), page);
    assert.equal(first.calls(), 5);
});

test("official windows share later history pages without mixing archive status or offsets", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-archive-page-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const channels = officialBoardChannels(directory);
    const first = fixture(directory, channels);
    const second = fixture(directory, channels);
    const query = { ...account, kind: "cloud", action: "history", archived: true, offset: 100 };
    const page = { rows: [], nextOffset: 200 };
    const final = { rows: [], nextOffset: null };
    const active = { rows: [], nextOffset: 300 };
    first.native.push(account);
    await first.request(workspace, { accountScope: scope, enabled: true });
    const pending = deferred<typeof page>();
    first.native.push(pending.promise, final, active);
    const activeQuery = { ...query, archived: false };
    const requests = [
        first.request(desktop, query),
        second.request(desktop, query),
        first.request(desktop, { ...query, offset: 200 }),
        first.request(desktop, activeQuery),
        second.request(desktop, activeQuery),
    ];
    assert.equal(first.calls(), 4);
    assert.equal(second.calls(), 0);
    second.native.push(account, account);
    pending.resolve(page);
    assert.deepEqual(await Promise.all(requests), [page, page, final, active, active]);
    assert.equal(second.calls(), 2);
});

test("the remaining App window can take over the active first page when its sender closes", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-head-owner-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const channels = officialBoardChannels(directory);
    const first = fixture(directory, channels);
    const second = fixture(directory, channels);
    const read = { ...account, kind: "cloud", action: "history", archived: false, offset: 0 };
    const page = { rows: [], nextOffset: null };
    first.native.push(account);
    await first.request(workspace, { accountScope: scope, enabled: true });
    const blocked = deferred<typeof page>();
    first.native.push(blocked.promise);
    const closing = assert.rejects(first.request(desktop, read), /closed/);
    second.native.push(page);
    const remaining = second.request(desktop, read);
    assert.equal(second.calls(), 0);
    blocked.reject(new Error("Window closed"));
    await closing;
    assert.deepEqual(await remaining, page);
    assert.equal(second.calls(), 1);
});

test("the official bridge checks the workspace before enabling cloud reads or storing notes", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-board-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const { calls, native, request } = fixture(directory);
    const read = { ...account, kind: "cloud", action: "history", archived: false, offset: 0 };
    await assert.rejects(request(desktop, read), /停用/);
    assert.equal(calls(), 0);
    native.push(account);
    await assert.rejects(
        request(workspace, { accountScope: "0".repeat(64), enabled: true }),
        /工作区已变更/,
    );
    native.push(account);
    const setting = { accountScope: scope, enabled: true };
    assert.deepEqual(await request(workspace, setting), setting);
    native.push({ rows: [], nextOffset: null });
    assert.deepEqual(await request(desktop, read), { rows: [], nextOffset: null });
    const beforeInvalid = calls();
    await assert.rejects(request(desktop, { ...read, offset: -1 }), /history window/);
    assert.equal(calls(), beforeInvalid);
    const id = JSON.stringify(["chatgpt", scope, boardId]);
    const record = { note: "Keep", version: 1, inputVersion: 0 };
    const write = { account: scope, id, expected: 0, record };
    const other = { ...account, userId: "another-user" };
    native.push(other);
    await assert.rejects(request(records, write), /工作区已变更/);
    native.push(account);
    await assert.rejects(request(records, write), /原生.*证据/);
    const detail = { ...account, kind: "cloud", action: "read", id: boardId, evidence: true };
    const row = {
        id: boardId,
        title: "Current",
        origin: null,
        archived: false,
        activity: runningObservation,
    };
    native.push(row, account);
    const proof = ((await request(desktop, detail)) as CloudConversation).recordEvidence;
    assert(proof);
    await request(records, { ...write, evidence: proof.id });
    const reopened = fixture(directory);
    reopened.native.push(other);
    await assert.rejects(reopened.request(records, scope), /工作区已变更/);
    reopened.native.push(account);
    assert.deepEqual(await reopened.request(records, scope), { [id]: record });
    native.push(account);
    await request(workspace, { ...setting, enabled: false });
    native.push(account);
    await assert.rejects(
        request(records, { ...write, expected: 1, record: { ...record, version: 2 } }),
        /停用/,
    );
});

for (const unavailable of ["archived", "interrupted"] as const) {
    test(`a ${unavailable} cloud conversation cannot commit metadata with an old detail`, async (t) => {
        const directory = mkdtempSync(join(tmpdir(), "official-cloud-metadata-evidence-"));
        t.after(() => rmSync(directory, { recursive: true, force: true }));
        const { native, request } = fixture(directory);
        const row = {
            id: boardId,
            title: "Current",
            origin: null,
            archived: false,
            activity: runningObservation,
        };
        const detail = { ...account, kind: "cloud", action: "read", id: boardId, evidence: true };
        const read = async (value: unknown) => {
            native.push(value);
            return ((await request(desktop, detail)) as CloudConversation).recordEvidence;
        };
        native.push(account);
        await request(workspace, enableCloud);
        const old = await read(row);
        assert(old);
        const blocked =
            unavailable === "archived"
                ? { ...row, archived: true }
                : {
                      ...row,
                      activity: {
                          turnId: boardId,
                          replyAt: null,
                          phase: null,
                          unattributedInterruptionAt: 100,
                      },
                  };
        assert.equal(Boolean(await read(blocked)), unavailable === "interrupted");
        const write = {
            account: scope,
            id: encodeCloudCardId(scope, boardId),
            expected: 0,
            record: { note: "Saved", priority: "high", version: 1, inputVersion: 0 },
        };
        native.push(account);
        await assert.rejects(request(records, { ...write, evidence: old.id }), /原生.*证据/);
        if (unavailable === "interrupted") assert.ok(await read(row));
        const completed = {
            ...runningObservation,
            replyAt: 101,
            phase: {
                ...runningObservation.phase,
                state: "review",
                terminal: true,
                at: 101,
            },
        };
        const active = await read({ ...row, activity: completed });
        assert(active);
        native.push(account, account);
        await request(records, { ...write, evidence: active.id });
        assert.deepEqual(await request(records, scope), { [write.id]: write.record });
    });
}

test("the official bridge journals uncertain cloud writes and rejects writes after disable", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-board-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const { calls, native, request } = fixture(directory);
    const write = {
        ...account,
        kind: "cloud",
        action: "change",
        id: boardId,
        boardRoute: boardId,
        generation: boardId,
        change: { kind: "archive", archived: true, updatedAt: 0 },
    };
    assert.deepEqual(await request(desktop, write), {
        status: "rejected",
        message: "此工作区的云端看板已停用",
    });
    native.push(account, { status: "pending" });
    await request(workspace, { accountScope: scope, enabled: true });
    assert.deepEqual(await request(desktop, write), { status: "pending" });
    assert.deepEqual(await request(desktop, write), { status: "pending" });
    assert.equal(calls(), 2);
    const reopened = fixture(directory);
    reopened.native.push(account);
    const [saved] = (await reopened.request(pending, scope)) as PendingCloudWrite[];
    assert.deepEqual(saved?.change, write.change);
    native.push(account);
    await request(workspace, { accountScope: scope, enabled: false });
    native.push(account);
    await assert.rejects(request(pending, scope), /停用/);
    assert.equal(((await request(desktop, write)) as { status: string }).status, "rejected");
    assert.equal(calls(), 4);
});

test("pending cloud writes remain in the journal until native readback", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-journal-owner-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const { native, request } = fixture(directory);
    const write = {
        ...account,
        kind: "cloud",
        action: "change",
        id: boardId,
        boardRoute: boardId,
        generation: boardId,
        change: { kind: "archive", archived: true, updatedAt: 0 },
    };
    native.push(account, { status: "pending" });
    await request(workspace, { accountScope: scope, enabled: true });
    assert.deepEqual(await request(desktop, write), { status: "pending" });
    const file = join(directory, "cloud-writes.json");
    const original = readFileSync(file, "utf8");
    const [stored] = JSON.parse(original)[scope] as { receipt: string; retryAt: number }[];
    assert(stored);
    native.push(account);
    await request(pending, scope, stored.receipt);
    assert.equal(readFileSync(file, "utf8"), original);
    native.push({ ...account, userId: "different-user" });
    await assert.rejects(request(pending, scope), /工作区已变更/);
    native.push(account);
    assert.deepEqual(await request(pending, scope), [
        { id: boardId, change: write.change, retryAt: stored.retryAt },
    ]);
});

test("a confirmed native archive is recoverable when saving its catalogue result fails", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 2000000 });
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-recovery-save-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const first = fixture(directory);
    const change = { kind: "archive", archived: true, updatedAt: 0 };
    const write = {
        ...account,
        kind: "cloud",
        action: "change",
        id: boardId,
        boardRoute: boardId,
        generation: boardId,
        change,
    };
    const archived = {
        id: boardId,
        title: "Archived while storage is unavailable",
        projectId: null,
        origin: "tpp",
        archived: true,
        createdAt: null,
        updatedAt: null,
    };
    const catalogues = join(directory, "cloud-catalogues");
    writeFileSync(catalogues, "path unavailable");
    first.native.push(account, { status: "confirmed", row: archived });
    await first.request(workspace, { accountScope: scope, enabled: true });
    assert.deepEqual(await first.request(desktop, write), { status: "pending" });
    rmSync(catalogues);

    const reopened = fixture(directory);
    reopened.native.push(account);
    const [saved] = (await reopened.request(pending, scope)) as PendingCloudWrite[];
    assert.deepEqual(saved?.change, change);
    reopened.native.push(archived);
    await reopened.request(desktop, { ...account, kind: "cloud", action: "read", id: boardId });
    reopened.native.push(account, account);
    assert.deepEqual(await reopened.request(pending, scope), []);
    const cached = (await reopened.request(catalogue, scope)) as { conversations: unknown[] };
    assert.deepEqual(cached.conversations, [{ ...archived, archiveConfirmedAt: 2000 }]);
});

test("a window cannot reuse a pending cloud receipt for a different edit", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-conflict-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const channels = officialBoardChannels(directory);
    const first = fixture(directory, channels);
    const second = fixture(directory, channels);
    const request = {
        ...account,
        kind: "cloud",
        action: "change",
        id: boardId,
        boardRoute: boardId,
        generation: boardId,
        change: { kind: "rename", previousTitle: "Old", title: "First" },
    };
    const dispatch = deferred<{ status: "pending" }>();
    first.native.push(account, dispatch.promise);
    await first.request(workspace, { accountScope: scope, enabled: true });
    const rename = first.request(desktop, request);
    assert.equal(first.calls(), 2);

    const conflictingRename = { ...request, change: { ...request.change, title: "Other" } };
    const archive = { ...request, change: { kind: "archive", archived: true, updatedAt: 0 } };
    const busy = { status: "rejected", message: "此会话正在处理另一项操作，请稍后重试" };
    assert.deepEqual(await second.request(desktop, conflictingRename), busy);
    dispatch.resolve({ status: "pending" });
    assert.deepEqual(await rename, { status: "pending" });
    assert.deepEqual(await second.request(desktop, request), { status: "pending" });
    assert.deepEqual(await second.request(desktop, archive), busy);
    assert.equal(second.calls(), 0);
});

test("cloud confirmation notifications contain a revision and only the current workspace can read it", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 2000000 });
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-confirmation-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const notifications: number[] = [];
    const channels = officialBoardChannels(directory, {
        confirmation: (revision) => notifications.push(revision),
        recordsChanged() {},
    });
    const first = fixture(directory, channels);
    const other = fixture(directory, channels);
    const row = {
        id: boardId,
        title: "Renamed",
        origin: null,
        archived: false,
        projectId: null,
        createdAt: null,
        updatedAt: null,
    };
    const request = {
        ...account,
        kind: "cloud",
        action: "change",
        id: boardId,
        boardRoute: boardId,
        generation: boardId,
        change: { kind: "rename", title: row.title, previousTitle: "Before" },
    };
    first.native.push(account, { status: "confirmed", row });
    await first.request(workspace, { accountScope: scope, enabled: true });
    assert.deepEqual(await first.request(desktop, request), {
        status: "confirmed",
        row,
        revision: 1,
    });
    assert.deepEqual(notifications, [1]);
    assert.equal(await other.request(cloudConfirmationChannel, "different-scope", 1), undefined);
    other.native.push({ ...account, userId: "different-user" });
    await assert.rejects(other.request(cloudConfirmationChannel, scope, 1), /工作区已变更/);

    const identity = deferred<typeof account>();
    other.native.push(identity.promise);
    const delayed = other.request(cloudConfirmationChannel, scope, 1);
    const archived = { ...row, archived: true };
    first.native.push({ status: "confirmed", row: archived });
    await first.request(desktop, {
        ...request,
        change: { kind: "archive", archived: true, updatedAt: 0 },
    });
    assert.deepEqual(notifications, [1, 2]);
    identity.resolve(account);
    assert.equal(await delayed, undefined);
    other.native.push(account);
    assert.deepEqual(await other.request(cloudConfirmationChannel, scope, 2), {
        revision: 2,
        row: { ...archived, archiveConfirmedAt: 2000 },
    });
});

test("only an App directory scan can save the enabled workspace catalogue", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1000 });
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-catalogue-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const first = fixture(directory);
    const saved = {
        checkedAt: 1000,
        projects: [],
        conversations: [
            {
                id: boardId,
                title: "Remembered",
                projectId: null,
                origin: "tpp",
                archived: false,
                createdAt: null,
                updatedAt: null,
            },
        ],
    };
    first.native.push(account);
    await first.request(workspace, { accountScope: scope, enabled: true });
    first.native.push(account);
    await assert.rejects(first.request(catalogue, scope, saved), /只读/);
    assert.equal(await first.request(catalogue, scope), null);

    const appDirectory = {
        projects: [],
        conversations: [
            { ...saved.conversations[0], activity: { phase: "private" }, running: true },
        ],
        conflicts: [],
        issues: [],
    };
    first.native.push(account, appDirectory, appDirectory, account);
    await first.request(readDirectory, scope, true);

    const reopened = fixture(directory);
    reopened.native.push(account);
    assert.deepEqual(await reopened.request(catalogue, scope), saved);
    t.mock.timers.tick(1000);
    const other = { ...account, userId: "other-user" };
    reopened.native.push(account, appDirectory, appDirectory, other, account);
    await assert.rejects(reopened.request(readDirectory, scope, true), /App 工作区已变更/);
    assert.deepEqual(await reopened.request(catalogue, scope), saved);
    reopened.native.push(other);
    await assert.rejects(reopened.request(catalogue, scope), /App 工作区已变更/);
    reopened.native.push(account, account);
    await reopened.request(workspace, { accountScope: scope, enabled: false });
    await assert.rejects(reopened.request(catalogue, scope), /已停用/);
});

test("a catalogue cannot be saved after its workspace was disabled and re-enabled", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-catalogue-retired-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const channels = officialBoardChannels(directory);
    const first = fixture(directory, channels);
    const second = fixture(directory, channels);
    const nativeDirectory = { projects: [], conversations: [], conflicts: [], issues: [] };
    const verify = deferred<typeof account>();
    const setting = { accountScope: scope, enabled: true };
    first.native.push(account);
    await first.request(workspace, setting);
    first.native.push(account, nativeDirectory, nativeDirectory, verify.promise);
    const old = first.request(readDirectory, scope, true);
    await t.waitFor(() => assert.equal(first.calls(), 5));
    second.native.push(account, account, account);
    await second.request(workspace, { ...setting, enabled: false });
    await second.request(workspace, setting);
    verify.resolve(account);
    await assert.rejects(old, /工作区设置已变更/);
    assert.equal(await second.request(catalogue, scope), null);
});

test("a cloud archive confirmation survives reopening before the first catalogue scan", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 2000000 });
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-archive-confirmation-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const active = {
        id: boardId,
        title: "Work",
        projectId: null,
        origin: "tpp",
        archived: false,
        createdAt: 5,
        updatedAt: 10,
    };
    const archived = { ...active, archived: true };
    const confirmed = { ...archived, archiveConfirmedAt: 2000 };
    const change = {
        ...account,
        kind: "cloud",
        action: "change",
        id: boardId,
        boardRoute: boardId,
        generation: boardId,
        change: { kind: "archive", updatedAt: 10, archived: true },
    };
    const first = fixture(directory);
    first.native.push(account, { status: "confirmed", row: archived });
    await first.request(workspace, { accountScope: scope, enabled: true });
    assert.deepEqual(await first.request(desktop, change), { status: "confirmed", row: confirmed });

    const reopened = fixture(directory);
    reopened.native.push(account);
    assert.deepEqual(await reopened.request(catalogue, scope), {
        checkedAt: 0,
        projects: [],
        conversations: [confirmed],
    });
    reopened.native.push({ rows: [archived], nextOffset: null });
    assert.deepEqual(
        await reopened.request(desktop, {
            ...account,
            kind: "cloud",
            action: "history",
            archived: true,
            offset: 0,
        }),
        { rows: [confirmed], nextOffset: null },
    );
    t.mock.timers.tick(1000);
    const incoming = {
        checkedAt: Date.now(),
        projects: [],
        conversations: [{ ...archived, archiveConfirmedAt: 1 }],
    };
    cloudCatalogueStore(directory).saveSnapshot(scope, incoming);
    reopened.native.push(account, { status: "confirmed", row: active }, account);
    assert.deepEqual(await reopened.request(catalogue, scope), {
        ...incoming,
        conversations: [confirmed],
    });
    await reopened.request(desktop, { ...change, change: { ...change.change, archived: false } });
    assert.deepEqual(await reopened.request(catalogue, scope), {
        ...incoming,
        conversations: [active],
    });
    reopened.native.push({ rows: [archived], nextOffset: null });
    assert.deepEqual(
        await reopened.request(desktop, {
            ...account,
            kind: "cloud",
            action: "history",
            archived: true,
            offset: 0,
        }),
        { rows: [archived], nextOffset: null },
    );
});

test("confirmed App edits survive a reopen and a catalogue started before their receipts", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 2000000 });
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-confirmed-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const chat = {
        id: boardId,
        title: "Original",
        projectId: null,
        origin: null,
        archived: false,
        createdAt: null,
        updatedAt: null,
    };
    const work = {
        ...chat,
        id: thread("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
        title: "Work",
        origin: "tpp",
        archived: true,
    };
    const saved = { checkedAt: 1000, projects: [], conversations: [chat, work] };
    const { native, request } = fixture(directory);
    cloudCatalogueStore(directory).saveSnapshot(scope, saved);
    native.push(account);
    await request(workspace, { accountScope: scope, enabled: true });
    const renamed = { ...chat, title: "Renamed" };
    const archived = { ...renamed, archived: true };
    const confirmed = { ...archived, archiveConfirmedAt: 2000 };
    const restored = { ...work, archived: false };
    for (const [edit, row] of [
        [{ kind: "rename", previousTitle: chat.title, title: renamed.title }, renamed],
        [{ kind: "archive", updatedAt: 0, archived: true }, archived],
        [{ kind: "archive", updatedAt: 0, archived: false }, restored],
    ] as const) {
        native.push({ status: "confirmed", row });
        await request(desktop, {
            ...account,
            kind: "cloud",
            action: "change",
            id: row.id,
            boardRoute: boardId,
            generation: boardId,
            change: edit,
        });
    }
    const reopened = fixture(directory);
    reopened.native.push(account);
    assert.deepEqual(await reopened.request(catalogue, scope), {
        ...saved,
        conversations: [confirmed, restored],
    });
    const extra = {
        ...chat,
        id: thread("cccccccc-cccc-4ccc-8ccc-cccccccccccc"),
        title: "More history",
    };
    const earlierRead = { ...saved, checkedAt: 1001, conversations: [chat, work, extra] };
    cloudCatalogueStore(directory).saveSnapshot(scope, earlierRead);
    reopened.native.push(account);
    assert.deepEqual(await reopened.request(catalogue, scope), {
        ...earlierRead,
        conversations: [confirmed, restored, extra],
    });
    const currentRead = {
        ...saved,
        checkedAt: Date.now() + 1,
        conversations: [{ ...archived, title: "Newer App title" }, restored],
    };
    cloudCatalogueStore(directory).saveSnapshot(scope, currentRead);
    reopened.native.push(account);
    assert.deepEqual(await reopened.request(catalogue, scope), {
        ...currentRead,
        conversations: [{ ...confirmed, title: "Newer App title" }, restored],
    });
});

test("another window can confirm a pending cloud archive and immediately restore it", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 2000000 });
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-readback-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const before = {
        id: boardId,
        title: "Work",
        projectId: null,
        origin: "tpp",
        archived: false,
        createdAt: null,
        updatedAt: null,
    };
    const archived = { ...before, archived: true };
    const confirmed = { ...archived, archiveConfirmedAt: 2000 };
    const saved = { checkedAt: 1000, projects: [], conversations: [before] };
    const write = {
        ...account,
        kind: "cloud",
        action: "change",
        id: boardId,
        boardRoute: boardId,
        generation: boardId,
        change: { kind: "archive", updatedAt: 0, archived: true },
    };
    const read = { ...account, kind: "cloud", action: "read", id: boardId };
    const channels = officialBoardChannels(directory);
    const first = fixture(directory, channels);
    const other = fixture(directory, channels);
    const dispatch = deferred<{ status: "pending" }>();
    cloudCatalogueStore(directory).saveSnapshot(scope, saved);
    first.native.push(account, dispatch.promise);
    await first.request(workspace, { accountScope: scope, enabled: true });
    const archive = first.request(desktop, write);
    other.native.push(account);
    const [pendingWrite] = (await other.request(pending, scope)) as PendingCloudWrite[];
    assert(pendingWrite);

    other.native.push(archived);
    await other.request(desktop, read);
    other.native.push(account);
    assert.deepEqual(await other.request(pending, scope), [pendingWrite]);
    dispatch.resolve({ status: "pending" });
    assert.deepEqual(await archive, { status: "pending" });

    other.native.push(before, { ...archived, id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" });
    await other.request(desktop, read);
    await other.request(desktop, read);
    other.native.push(account);
    assert.deepEqual(await other.request(pending, scope), [pendingWrite]);

    const delayed = deferred<typeof archived>();
    other.native.push(delayed.promise, archived);
    const staleRead = other.request(desktop, read);
    assert.deepEqual(await other.request(desktop, { ...read, observe: true }), confirmed);
    const reopened = fixture(directory);
    reopened.native.push(account);
    assert.deepEqual(await reopened.request(catalogue, scope), {
        ...saved,
        conversations: [confirmed],
    });
    reopened.native.push(account);
    assert.deepEqual(await reopened.request(pending, scope), []);
    const restore = { status: "confirmed", row: before };
    other.native.push(restore);
    assert.deepEqual(
        await other.request(desktop, { ...write, change: { ...write.change, archived: false } }),
        restore,
    );
    delayed.resolve(archived);
    assert.deepEqual(await staleRead, archived);
    reopened.native.push(account);
    assert.deepEqual(await reopened.request(catalogue, scope), saved);
});

test("an observed App change survives reopening without accepting a delayed older observation", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-observed-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const before = {
        id: boardId,
        title: "Original",
        projectId: null,
        origin: null,
        archived: false,
        createdAt: null,
        updatedAt: null,
    };
    const archived = { ...before, title: "Renamed outside the board", archived: true };
    const restored = { ...archived, archived: false };
    const saved = { checkedAt: 1000, projects: [], conversations: [before] };
    const read = { ...account, kind: "cloud", action: "read", id: boardId };
    const observe = { ...read, observe: true };
    const { native, request } = fixture(directory);
    cloudCatalogueStore(directory).saveSnapshot(scope, saved);
    native.push(account, archived, account);
    await request(workspace, { accountScope: scope, enabled: true });
    assert.deepEqual(await request(desktop, read), archived);
    assert.deepEqual(await request(catalogue, scope), saved);

    let finishStale!: (result: typeof archived) => void;
    native.push(
        new Promise<typeof archived>((resolve) => {
            finishStale = resolve;
        }),
    );
    const stale = request(desktop, observe);
    assert.equal(native.length, 0);
    native.push(archived);
    await request(desktop, observe);
    const reopened = fixture(directory);
    reopened.native.push(account);
    assert.deepEqual(await reopened.request(catalogue, scope), {
        ...saved,
        conversations: [archived],
    });

    native.push(restored);
    await request(desktop, observe);
    finishStale(archived);
    await stale;
    const olderDirectory = { ...saved, checkedAt: 1001 };
    cloudCatalogueStore(directory).saveSnapshot(scope, olderDirectory);
    reopened.native.push(account);
    assert.deepEqual(await reopened.request(catalogue, scope), {
        ...olderDirectory,
        conversations: [restored],
    });
});

test("cloud catalogue replies retain their time through summary reads and can be cleared by the App branch", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "official-cloud-reply-time-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const row = {
        id: boardId,
        title: "Work",
        projectId: null,
        origin: "tpp",
        archived: false,
        createdAt: 10,
        updatedAt: 20,
    };
    const snapshot = { checkedAt: 1000, projects: [], conversations: [row] };
    const observe = { ...account, kind: "cloud", action: "read", id: boardId, observe: true };
    const { native, request } = fixture(directory);
    cloudCatalogueStore(directory).saveSnapshot(scope, snapshot);
    native.push(account, { ...row, activity: { replyAt: 18, turnId: "private" } });
    await request(workspace, { accountScope: scope, enabled: true });
    await request(desktop, observe);
    const reopened = fixture(directory);
    reopened.native.push(account);
    assert.deepEqual(await reopened.request(catalogue, scope), {
        ...snapshot,
        conversations: [{ ...row, recentReplyAt: 18 }],
    });

    const current = { ...row, updatedAt: 50, title: "Renamed" };
    const next = { ...snapshot, checkedAt: Date.now() + 1, conversations: [current] };
    cloudCatalogueStore(directory).saveSnapshot(scope, next);
    reopened.native.push({ ...current, activity: null }, account);
    await reopened.request(desktop, observe);
    assert.deepEqual(await reopened.request(catalogue, scope), {
        ...next,
        conversations: [{ ...current, recentReplyAt: 18 }],
    });

    reopened.native.push({ ...current, activity: { replyAt: null } }, account);
    await reopened.request(desktop, observe);
    assert.deepEqual(await reopened.request(catalogue, scope), {
        ...next,
        conversations: [{ ...current, recentReplyAt: null }],
    });
});

test("a client summary authorizes placement but cannot renew previous detail evidence", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "client-summary-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const { native, request } = fixture(directory);
    const summary = { id: boardId, title: "Work", origin: "tpp", archived: false };
    const detail = { ...account, kind: "cloud", action: "read", id: boardId, evidence: true };
    native.push(
        account,
        summary,
        { ...summary, activity: runningObservation },
        { coverage: "local", conversations: [summary] },
        account,
    );
    await request(workspace, enableCloud);
    assert.ok(((await request(desktop, detail)) as CloudConversation).recordEvidence);
    const proof = ((await request(desktop, detail)) as CloudConversation).recordEvidence;
    assert(proof);
    await request(desktop, { ...account, kind: "cloud", action: "client-directory" });
    await assert.rejects(request(records, executionWrite(proof)), /原生.*证据/);
});

test("a window's directory receipt can observe a client turn but cannot edit the note", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "client-observation-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const { native, request } = fixture(directory);
    const observation = {
        id: boardId,
        title: "Work",
        origin: "tpp",
        archived: false,
        activity: runningObservation,
    };
    native.push(account, { coverage: "local", conversations: [observation] }, account, account);
    await request(workspace, enableCloud);
    const data = (await request(desktop, {
        ...account,
        kind: "cloud",
        action: "client-directory",
    })) as { conversations: CloudConversation[] };
    const proof = data.conversations[0]?.recordEvidence;
    assert(proof);
    const update = executionWrite(proof);
    await assert.rejects(
        request(records, {
            ...update,
            lifecycle: undefined,
            record: { ...update.record, note: "unexpected" },
        }),
        /原生.*证据/,
    );
    await request(records, update);
});

test("only explicit sync reaches Desktop history and a switched account cannot publish its page", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "desktop-sync-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const { native, request, calls } = fixture(dir);
    const sync = "codex-enhancer:cloud-sync";
    native.push(account);
    await request(workspace, enableCloud);
    const page = deferred<object>();
    const row = {
        id: boardId,
        title: "Test",
        archived: false,
        origin: null,
        createdAt: 1,
        updatedAt: 2,
        projectId: null,
    };
    native.push(account, page.promise, { ...account, userId: "switched" });
    const started = await request(sync, { accountScope: scope, mode: "start" });
    assert.equal((started as { state: string }).state, "running");
    assert.equal(calls(), 3);
    page.resolve({ rows: [row], projects: [], conflicts: [], next: null, skipped: 0 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls(), 4);
    assert.equal(cloudCatalogueStore(dir).snapshot(scope), null);
    const batch = { rows: [], projects: [], conflicts: [], next: null, skipped: 0 };
    native.push(account, { ...batch, rows: [row] }, account, batch, account, batch, account);
    await request(sync, { accountScope: scope, mode: "resume" });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(cloudCatalogueStore(dir).snapshot(scope)?.conversations[0]?.id, boardId);
    assert.equal(native.length, 0);
});
