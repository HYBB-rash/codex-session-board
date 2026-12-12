import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { CloudConversation } from "../../../extensions/cloud-directory.js";
import { accountKey, encodeCloudCardId } from "../../../extensions/desktop/identity.js";
import { createBoardAuthority } from "./ports/host.js";
import { boardStorageChannels, cloudWorkspaceScope, saveCloudWorkspace } from "./storage.js";

const thread = "00000000-0000-4000-8000-000000000001";
const sibling = "00000000-0000-4000-8000-000000000002";
const channel = "codex-enhancer:cloud-board-records";

function identity(accountId: string, userId: string) {
    const owner = { accountId, userId };
    const scope = cloudWorkspaceScope(accountKey(owner));
    return { owner, scope, id: encodeCloudCardId(scope, thread) };
}

const current = identity("workspace", "user");
const otherUser = identity("workspace", "other");
const otherWorkspace = identity("other", "user");

function installation(t: TestContext) {
    const directory = mkdtempSync(join(tmpdir(), "cloud-ledger-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    return directory;
}

function worker(directory: string, input: unknown) {
    const args = [join(__dirname, "storage.js"), directory, "official"];
    return new Promise<unknown>((resolve, reject) => {
        const child = execFile(process.execPath, args, (error, stdout) => {
            if (error) reject(error);
            else resolve(JSON.parse(stdout));
        });
        child.stdin?.end(JSON.stringify(["cloud-board-records", [input]]));
    });
}

test("cloud record reads exclude misplaced keys without rewriting legacy data", (t) => {
    const directory = installation(t);
    const file = join(directory, "cloud-records.json");
    const { scope, id } = current;
    const record = { note: "Mine", version: 3, inputVersion: 1, manual: true };
    const misplaced = {
        [otherUser.id]: { ...record, note: "Different user" },
        [otherWorkspace.id]: { ...record, note: "Different workspace" },
        [thread]: { ...record, note: "Unscoped" },
    };
    const saved = { ...record, state: "to_archive", title: { state: "review" } };
    const raw = JSON.stringify({ [scope]: { [id]: saved, ...misplaced } });
    writeFileSync(file, raw);
    const records = boardStorageChannels(directory, "desktop").get(channel);
    assert(records);
    const own = { ...record, legacyPlacement: "review" };
    assert.deepEqual(records(scope), { [id]: own });
    assert.equal(readFileSync(file, "utf8"), raw);
    const next = { ...own, note: "Revised", version: 4 };
    records({ account: scope, id, expected: 3, record: next });
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
        [scope]: { [id]: next, ...misplaced },
    });
});

test("concurrent manual saves arbitrate per installation, user, workspace and session across restarts", async (t) => {
    const directory = installation(t);
    const separate = installation(t);
    const update = ({ scope, id }: typeof current, note: string) => ({
        account: scope,
        id,
        expected: 0,
        record: { note, priority: "high", version: 1, inputVersion: 0 },
    });
    const first = update(current, "First");
    const second = update(current, "Second");
    const user = update(otherUser, "Other user");
    const workspace = update(otherWorkspace, "Other workspace");
    const session = {
        ...update(current, "Other session"),
        id: encodeCloudCardId(current.scope, sibling),
    };
    const isolated = update(current, "Other installation");
    const [a, b, ...independent] = await Promise.allSettled([
        ...[first, second, user, workspace, session].map((write) => worker(directory, write)),
        worker(separate, isolated),
    ]);
    for (const outcome of independent)
        assert.deepEqual(outcome, { status: "fulfilled", value: null });
    assert(a && b);
    const loser = a.status === "fulfilled" ? b : a;
    assert.equal([a, b].filter((result) => result.status === "fulfilled").length, 1);
    assert(loser.status === "rejected");
    assert.match(String(loser.reason), /卡片已更新/);
    const winner = a.status === "fulfilled" ? first : second;
    assert.deepEqual(await worker(directory, current.scope), {
        [current.id]: winner.record,
        [session.id]: session.record,
    });
    for (const { account, id, record } of [user, workspace])
        assert.deepEqual(await worker(directory, account), { [id]: record });
    assert.deepEqual(await worker(separate, current.scope), { [current.id]: isolated.record });
});

type Identity = typeof current;

function seedRecords(directory: string) {
    const file = join(directory, "cloud-records.json");
    const seeded = [current, otherUser, otherWorkspace].map(({ scope, id }) => {
        saveCloudWorkspace(directory, scope, true);
        const old = { version: 1, inputVersion: 0, priority: "low" };
        return [
            scope,
            {
                [id]: { ...old, note: scope },
                [encodeCloudCardId(scope, sibling)]: { ...old, note: "Sibling" },
            },
        ];
    });
    writeFileSync(file, JSON.stringify(Object.fromEntries(seeded)));
    return file;
}

function accessFixture(t: TestContext, origin: null | "tpp") {
    const directory = installation(t);
    const { storage, cloud } = createBoardAuthority(directory, "desktop");
    const records = storage.get(channel);
    assert(records);
    const file = seedRecords(directory);
    const document = {};
    const row = {
        id: thread,
        title: "Same title",
        origin,
        archived: false,
        activity: {
            turnId: thread,
            replyAt: 20,
            phase: {
                key: "done",
                turnId: thread,
                state: "review",
                terminal: true,
                at: 20,
                reason: "done",
            },
        },
    };
    return {
        disk: () => readFileSync(file, "utf8"),
        context: (owner: Identity["owner"] | null) =>
            cloud.desktop({ kind: "context" }, async () => owner, document),
        access: (input: unknown, owner: unknown, sender = document) =>
            records(async () => owner, input, undefined, sender),
        async edit({ owner, scope, id }: Identity) {
            const detail = { ...owner, kind: "cloud", action: "read", id: thread, evidence: true };
            const result = (await cloud.desktop(
                detail,
                async () => row,
                document,
            )) as CloudConversation;
            assert(result.recordEvidence);
            return {
                account: scope,
                id,
                evidence: result.recordEvidence.id,
                expected: 1,
                record: { note: "Edited", priority: "high", version: 2, inputVersion: 0 },
            };
        },
    };
}

for (const [view, origin] of [
    ["Chat", null],
    ["Work", "tpp"],
] as const) {
    test(`${view} cannot transfer save access to a sibling session, another document or another owner`, async (t) => {
        const { edit, disk, access } = accessFixture(t, origin);
        const before = disk();
        const write = await edit(current);
        const invalid = /原生.*证据/;
        const siblingKey = encodeCloudCardId(current.scope, sibling);
        await assert.rejects(access({ ...write, id: siblingKey }, current.owner), invalid);
        await assert.rejects(access(write, current.owner, {}), invalid);
        for (const other of [otherUser, otherWorkspace]) {
            await assert.rejects(access(other.scope, current.owner), /工作区已变更/);
            await assert.rejects(access({ ...write, id: other.id }, current.owner), invalid);
            const foreign = { ...write, account: other.scope, id: other.id };
            await assert.rejects(access(foreign, current.owner), /工作区已变更/);
            await assert.rejects(access(foreign, other.owner, {}), invalid);
        }
        assert.equal(disk(), before);
        await access(write, current.owner);
        const expected = JSON.parse(before);
        expected[current.scope][current.id] = write.record;
        assert.deepEqual(JSON.parse(disk()), expected);
    });

    for (const [name, other] of [
        ["user", otherUser],
        ["workspace", otherWorkspace],
    ] as const) {
        test(`${view} cannot reuse a save after switching ${name} and back without opening the other board`, async (t) => {
            const { edit, context, disk, access } = accessFixture(t, origin);
            const before = disk();
            const write = await edit(current);
            await context(other.owner);
            await context(current.owner);
            await assert.rejects(access(write, current.owner), /原生.*证据/);
            assert.equal(disk(), before);
            await access(await edit(current), current.owner);
        });

        test(`${view} rejects a late ${name} check without retiring the new view's save`, async (t) => {
            const { edit, disk, access } = accessFixture(t, origin);
            const before = disk();
            const write = await edit(current);
            let release!: (identity: Identity["owner"]) => void;
            const held = new Promise<Identity["owner"]>((resolve) => {
                release = resolve;
            });
            const read = access(current.scope, held);
            const save = access(write, held);
            const next = await edit(other);
            release(current.owner);
            await Promise.all([
                assert.rejects(read, /工作区已变更/),
                assert.rejects(save, /工作区已变更|原生.*证据/),
            ]);
            assert.equal(disk(), before);
            await access(next, other.owner);
            const expected = JSON.parse(before);
            expected[other.scope][other.id] = next.record;
            assert.deepEqual(JSON.parse(disk()), expected);
        });
    }
}

for (const owner of [null, otherUser.owner, otherWorkspace.owner]) {
    test(`a failed native identity check for ${JSON.stringify(owner)} retires the old proof`, async (t) => {
        const { edit, disk, access } = accessFixture(t, null);
        const before = disk();
        const write = await edit(current);
        await assert.rejects(access(write, owner), /工作区(已变更|不可用)/);
        await assert.rejects(access(write, current.owner), /原生.*证据/);
        assert.equal(disk(), before);
    });
}
