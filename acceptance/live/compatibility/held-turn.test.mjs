import assert from "node:assert/strict";
import { test } from "node:test";
import { bindTurn, requestIdentity, verifyCompletion } from "./held-turn.mjs";

const main = { threadId: "visible", turnId: "active" };
const title = { threadId: "ephemeral", turnId: "summary" };
const running = { id: "active", status: "inProgress" };
const snapshot = (turns) => ({ thread: { id: "visible", turns } });

test("the title generator can see the same input before the visible thread has a turn", async () => {
    const body = ({ threadId, turnId }) => ({
        input: "same text",
        client_metadata: { thread_id: threadId, turn_id: turnId },
    });
    const held = [requestIdentity(body(title))];
    let calls = 0;
    const read = await bindTurn(
        "visible",
        held,
        (ready) => {
            assert.equal(ready(), undefined);
            assert.equal(calls, 0);
            held.push(requestIdentity(body(main)));
            return ready();
        },
        () => {
            calls++;
            return snapshot([running]);
        },
    );
    assert.deepEqual(await read(), { ...main, status: "inProgress" });
    assert.equal(calls, 1);
    held.push(main);
    await assert.rejects(read, /multiple requests/);
});

test("a missing model identity, empty, duplicate or cross-thread read is not retryable", async () => {
    const poll = (ready) => ready();
    await assert.rejects(bindTurn("visible", [{ threadId: "visible" }], poll), /held turn ID/);
    for (const bad of [
        snapshot([]),
        snapshot([running, running]),
        snapshot([{ ...running, id: "replacement" }]),
        snapshot([{ ...running, status: "interrupted" }]),
        { thread: { id: "other", turns: [running] } },
    ]) {
        const answers = [snapshot([running]), bad, snapshot([{ ...running, status: "completed" }])];
        const read = await bindTurn("visible", [title, main], poll, () => answers.shift());
        assert.deepEqual(await read(), { ...main, status: "inProgress" });
        await assert.rejects(verifyCompletion(read));
        assert.equal(answers.length, 1);
    }
});
