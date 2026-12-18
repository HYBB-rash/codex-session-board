import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { budget, invocation } from "../../../scripts/compatibility/agent.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";

function eventsFor(thread, answer) {
    return [
        { type: "thread.started", thread_id: thread },
        { type: "turn.started" },
        {
            type: "item.completed",
            item: { type: "agent_message", phase: "final_answer", text: JSON.stringify(answer) },
        },
        { type: "turn.completed", usage: { input_tokens: 10, output_tokens: 2 } },
    ]
        .map((item) => JSON.stringify(item))
        .join("\n");
}

const body = { schemaVersion: 2, capability: "native-modes", inputs: { budget } };
const taskId = sha256(JSON.stringify(body));
export const task = { ...body, taskId };
export function fakeInvocation(folder) {
    const { taskId } = task;
    const nonce = randomUUID(),
        thread = randomUUID();
    const { input, schemaText, args } = invocation(folder, task, nonce);
    const answer = {
        nonce,
        taskId,
        outcome: "edited",
        reason: "test",
        edits: [{ site: "mode", path: "fixture.ts", code: "fixture" }],
    };
    const events = eventsFor(thread, answer);
    const receipt = {
        taskId,
        nonce,
        args,
        budget: { ...budget },
        durationMs: 10,
        exitCode: 0,
        error: null,
        signal: null,
        overloaded: false,
        timedOut: false,
        executable: {
            file: join(folder, "removed", "codex"),
            version: "codex-cli 1.2.3",
            sha256: sha256("fixture"),
        },
        requestSha256: sha256(input),
        eventsSha256: sha256(events),
        stderrSha256: sha256(""),
    };
    const files = {
        "schema.json": schemaText,
        "request.txt": input,
        "events.jsonl": events,
        "stderr.log": "",
    };
    return { folder, task, nonce, thread, answer, receipt, files };
}
