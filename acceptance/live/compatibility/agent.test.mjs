import assert from "node:assert/strict";
import { test } from "node:test";
import { budget, inspectAgent } from "../../../scripts/compatibility/agent.mjs";
import { automatic } from "../../../scripts/compatibility/enrollment.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";

const nonce = "first",
    taskId = "task";
const answer = {
    nonce,
    taskId,
    outcome: "edited",
    edits: [{ site: "mode", path: "adapter.ts", code: "untrusted" }],
    reason: "self report",
};
const usage = { input_tokens: 40, output_tokens: 10 };
function events(output = answer) {
    return [
        { type: "thread.started", thread_id: "isolated" },
        { type: "turn.started" },
        {
            type: "item.completed",
            item: { type: "agent_message", phase: "final_answer", text: JSON.stringify(output) },
        },
        { type: "turn.completed", usage },
    ];
}
function inspect(log, extra = {}) {
    const text = log.map((row) => JSON.stringify(row)).join("\n");
    return inspectAgent(
        { exitCode: 0, durationMs: 1000, taskId, nonce, eventsSha256: sha256(text), ...extra },
        text,
        taskId,
        nonce,
    );
}

test("a fresh Agent message is only a proposed edit, never an approval", () => {
    const parsed = inspect(events());
    assert.deepEqual(parsed.answer, answer);
    assert.equal(parsed.candidate, undefined);
});

test("force-agent turns a deterministic profile task into a real Agent task", () => {
    const task = {
        inputs: { forceAgent: true, trial: { needsProfile: true } },
        allowedFiles: ["src/extensions/desktop/native-modules.ts"],
        sites: { commands: {} },
    };
    assert.equal(automatic(task), false);
});
for (const [fault, override] of Object.entries({
    timeout: { timedOut: true },
    overload: { overloaded: true },
    signal: { signal: "SIGKILL" },
    exit: { exitCode: 1 },
    deadline: { durationMs: budget.seconds * 1000 + 1 },
    old: { nonce: "old" },
    tamper: { eventsSha256: "changed" },
    process: { error: "ENOENT" },
}))
    test(`reject Agent ${fault} independently of valid-looking output`, () => {
        assert.throws(() => inspect(events(), override));
    });
test("refuse empty, stale, missing, injected or forged final results", () => {
    for (const patch of [
        { taskId: "wrong" },
        { nonce: "past" },
        { outcome: "blocked" },
        { edits: [] },
        { tests: ["echo pass"] },
        { reason: "" },
    ])
        assert.throws(() => inspect(events({ ...answer, ...patch })));
    const [thread, start, item, done] = events();
    const tool = { type: "item.completed", item: { type: "command_execution" } };
    const overspend = { ...done, usage: { ...usage, output_tokens: budget.outputTokens + 1 } };
    for (const transcript of [
        [],
        [thread, start, done],
        [thread, start, item],
        [thread, start, item, item, done],
        [thread, start, tool, item, done],
        [thread, start, item, overspend],
    ])
        assert.throws(() => inspect(transcript));
});
