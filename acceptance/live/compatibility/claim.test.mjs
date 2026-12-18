import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { begin, privateDirectory, save } from "../../../scripts/compatibility/evidence.mjs";
import { decline } from "../../../scripts/compatibility/refusal.mjs";
import { claim } from "../../../scripts/compatibility/repair.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";

import { fakeInvocation, task } from "./invocation-fixture.mjs";

function state(t) {
    const root = mkdtempSync(join(tmpdir(), "task-cache-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    return root;
}
test("same inputs do not start a second task, even after failure, without an explicit bounded retry", (t) => {
    const root = state(t);
    const first = begin(root);
    assert.equal(claim(first, task, false), undefined);
    assert.throws(() => claim(begin(root), task, true), /running or incomplete/);
    first.finish("blocked", "failure");
    assert.throws(() => claim(begin(root), task, false), /prior repair blocked/);
    assert.equal(claim(begin(root), task, true), undefined);
    assert.equal(
        claim(begin(root), { ...task, taskId: sha256("changed input") }, false),
        undefined,
    );
});
function finishRepair(first) {
    const folder = privateDirectory(join(first.dir, "agent-1"));
    const { answer, receipt, files } = fakeInvocation(folder);
    for (const [name, data] of Object.entries(files)) save(join(folder, name), data);
    save(join(folder, "receipt.json"), receipt);
    const repair = {
        taskId: task.taskId,
        nonce: answer.nonce,
        agent: "agent-1",
        patchSha256: sha256("patch"),
        reason: "fixture",
        eventsSha256: receipt.eventsSha256,
    };
    first.record.repair = repair;
    first.record.candidate = { path: "fixture", sha256: sha256("fixture") };
    first.step("fixture", () => {});
    first.finish("pending");
    return { answer, folder };
}
test("only the original proposal can be reused, not its test or approval status", (t) => {
    const root = state(t);
    const first = begin(root);
    claim(first, task, false);
    const { answer, folder } = finishRepair(first);
    const reused = claim(begin(root), task, false);
    assert.deepEqual(reused.answer, answer);
    assert.equal(join(root, "runs", reused.reused), first.dir);
    assert(!reused.candidate);
    writeFileSync(join(folder, "events.jsonl"), "stale");
    assert.throws(() => claim(begin(root), task, false), /evidence or artifact changed/);
});
test("earlier blocked attempts cannot hide a running or successful retry", (t) => {
    const root = state(t);
    const blocked = begin(root);
    claim(blocked, task, false);
    blocked.finish("blocked", "service unavailable");
    const retry = begin(root);
    claim(retry, task, true);
    assert.throws(() => claim(begin(root), task, false), /running or incomplete/);
    const { answer } = finishRepair(retry);
    const reused = claim(begin(root), task, false);
    assert.deepEqual(reused.answer, answer);
    assert.equal(join(root, "runs", reused.reused), retry.dir);
});

test("a refusal never triggers automatic repair or reuse; ask explicitly for a different proposal", (t) => {
    const root = state(t);
    const initial = begin(root);
    claim(initial, task, false);
    finishRepair(initial);
    decline(initial.dir, sha256(readFileSync(join(initial.dir, "report.json"))));
    assert.throws(() => claim(begin(root), task, false), /declined proposal/);
    const retry = begin(root);
    assert.equal(claim(retry, task, true), undefined);
    retry.finish("blocked", "test");
});

test("a deterministic profile carries no Agent capability and reuses only the patch identity", (t) => {
    const root = state(t);
    const first = begin(root);
    const details = { inputs: { trial: { needsProfile: true } }, sites: {}, allowedFiles: [] };
    const taskId = sha256(JSON.stringify(details));
    const task = { ...details, taskId };
    claim(first, task, false);
    const patchSha256 = sha256("data");
    first.record.repair = { taskId, patchSha256, method: "verified-profile" };
    first.record.candidate = { path: "fixture", sha256: sha256("fixture") };
    first.step("fixture", () => {});
    first.finish("pending");
    const replay = claim(begin(root), task, false);
    assert.deepEqual(Object.keys(replay).sort(), ["expectedPatch", "reused"]);
    assert.equal(replay.expectedPatch, patchSha256);
    decline(first.dir, sha256(readFileSync(join(first.dir, "report.json"))));
    assert.throws(() => claim(begin(root), task, false), /declined proposal/);
});

test("the ledger fence excludes overlapping seals and refusals, including another task", async (t) => {
    const { lock, inLedger } = await import("../../../scripts/compatibility/lock.mjs");
    const root = state(t);
    const held = () => assert.throws(() => lock(root), /running or incomplete/);
    const other = state(t);
    inLedger(root, () => {
        held();
        lock(other)();
    });
    assert.throws(
        () =>
            inLedger(root, () => {
                held();
                throw Error("during sealing");
            }),
        /during sealing/,
    );
    lock(root)();
});

test("linked readers may overlap but a write conflict stops without waiting on the other ledger", async (t) => {
    const { lock, inLedger } = await import("../../../scripts/compatibility/lock.mjs");
    const a = state(t),
        b = state(t),
        c = state(t);
    inLedger(a, (protect) => {
        protect(a);
        protect(b);
        protect(b);
        inLedger(c, (second) => {
            second(b);
            assert.throws(() => second(a), /ledger busy/);
        });
        assert.throws(() => lock(b)(), /running or incomplete/);
    });
    lock(a)();
    lock(b)();
    lock(c)();
});
