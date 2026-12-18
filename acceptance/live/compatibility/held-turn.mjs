import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

export function requestIdentity({ client_metadata: metadata }) {
    return { threadId: metadata?.thread_id, turnId: metadata?.turn_id };
}

export async function bindTurn(threadId, held, until, read) {
    const matches = (request) => request.threadId === threadId;
    const request = await until(() => held.find(matches), "held request for the visible thread");
    const { turnId } = request;
    assert(typeof turnId === "string" && turnId, "missing held turn ID");
    return async () => {
        const { thread } = await read();
        assert.deepEqual(
            held.filter(matches),
            [request],
            "multiple requests for the visible thread",
        );
        assert.equal(thread.id, threadId, "RPC thread changed");
        assert.equal(thread.turns.length, 1, "expected exactly one turn after the held request");
        const [turn] = thread.turns;
        assert.equal(turn.id, turnId, "RPC does not describe the held turn");
        return { threadId, turnId, status: turn.status };
    };
}

export async function verifyCompletion(read) {
    const deadline = performance.now() + 18000;
    while (performance.now() < deadline) {
        const { status } = await read();
        if (status === "completed") return;
        assert.equal(status, "inProgress", "unexpected status on the held turn");
        await delay(250);
    }
    throw Error("Timed out: completed turn");
}
