import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { accountKey, encodeCloudCardId } from "../../../extensions/desktop/identity.js";
import { boardStorageChannels, cloudWorkspaceScope } from "./storage.js";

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
