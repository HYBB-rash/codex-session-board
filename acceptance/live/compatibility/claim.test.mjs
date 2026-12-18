import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { begin, privateDirectory, save } from "../../../scripts/compatibility/evidence.mjs";
import { claim } from "../../../scripts/compatibility/repair.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";

const task = { taskId: sha256("repair"), sites: {} };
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
    const answer = {
        taskId: task.taskId,
        nonce: "fresh",
        reason: "fixture",
        outcome: "edited",
        edits: [{ site: "mode", path: "file", code: "expr" }],
    };
    const events = [
        { type: "thread.started", thread_id: "fixture" },
        { type: "turn.started" },
        {
            type: "item.completed",
            item: { type: "agent_message", phase: "final_answer", text: JSON.stringify(answer) },
        },
        { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } },
    ]
        .map((x) => JSON.stringify(x))
        .join("\n");
    save(join(folder, "events.jsonl"), events);
    save(join(folder, "receipt.json"), {
        nonce: answer.nonce,
        taskId: task.taskId,
        durationMs: 10,
        exitCode: 0,
        eventsSha256: sha256(events),
    });
    const repair = {
        taskId: task.taskId,
        nonce: answer.nonce,
        agent: "agent-1",
        patchSha256: sha256("patch"),
        reason: "fixture",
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
