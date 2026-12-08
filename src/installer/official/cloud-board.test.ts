import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { accountKey } from "../../extensions/desktop/identity.js";
import type { PendingCloudWrite } from "../../runtime/board/cloud-write-journal.js";
import { cloudWorkspaceScope } from "../../runtime/board/storage.js";
import type { CdpConnection } from "./attach.js";
import { invokeOfficialBoard, officialBoardChannels } from "./board.js";

const account = { accountId: "cloud-workspace", userId: "user" };
const scope = cloudWorkspaceScope(accountKey(account));
const boardId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const desktop = "codex-enhancer:board-desktop";
const workspace = "codex-enhancer:cloud-workspace";
const records = "codex-enhancer:cloud-board-records";
const pending = "codex-enhancer:cloud-pending-writes";
const catalogue = "codex-enhancer:cloud-catalogue";

function fixture(directory: string) {
    const native: unknown[] = [];
    let calls = 0;
    const connection: CdpConnection = {
        async call(method, params) {
            assert.equal(method, "Runtime.evaluate");
            assert.match(String((params as { expression: string }).expression), /fixtureBinding/);
            assert(native.length > 0, "unexpected call into App");
            calls++;
            return { result: { result: { value: native.shift() } } };
        },
        onEvent: () => () => {},
        close() {},
    };
    const channels = officialBoardChannels(directory);
    return {
        calls: () => calls,
        native,
        request: (channel: string, ...args: unknown[]) =>
            invokeOfficialBoard({ connection, binding: "fixtureBinding" }, channels, channel, args),
    };
}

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
    await request(records, { account: scope, id, expected: 0, record });
    assert.deepEqual(await fixture(directory).request(records, scope), { [id]: record });
});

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
    const [saved] = (await reopened.request(pending, scope)) as PendingCloudWrite[];
    assert.deepEqual(saved?.change, write.change);
    assert(saved);
    await reopened.request(pending, scope, saved.receipt);
    assert.deepEqual(await request(pending, scope), []);
    native.push(account);
    await request(workspace, { accountScope: scope, enabled: false });
    assert.equal(((await request(desktop, write)) as { status: string }).status, "rejected");
    assert.equal(calls(), 3);
});

test("the official bridge restores cloud catalogue metadata only for the enabled App workspace", async (t) => {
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
    first.native.push(account, account);
    await first.request(workspace, { accountScope: scope, enabled: true });
    await first.request(catalogue, scope, {
        ...saved,
        conversations: [
            { ...saved.conversations[0], activity: { phase: "private" }, running: true },
        ],
    });

    const reopened = fixture(directory);
    reopened.native.push(account, account);
    await reopened.request(catalogue, scope, { ...saved, checkedAt: 999, conversations: [] });
    assert.deepEqual(await reopened.request(catalogue, scope), saved);
    reopened.native.push({ ...account, userId: "other-user" });
    await assert.rejects(reopened.request(catalogue, scope), /App 工作区已变更/);
    reopened.native.push(account, account);
    await reopened.request(workspace, { accountScope: scope, enabled: false });
    await assert.rejects(reopened.request(catalogue, scope), /已停用/);
});
