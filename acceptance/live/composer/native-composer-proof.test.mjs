import assert from "node:assert/strict";
import test from "node:test";
import { assertFirstTurn, assertUnsent } from "./native-composer-proof.mjs";

const marker = "ordinary native first message";
const threadId = "00000000-0000-0000-0000-000000000123";
const success = (method) =>
    `[AppServerConnection] response_routed method=${method} conversationId=${threadId} errorCode=null`;
function sample() {
    return {
        marker,
        threadId,
        thread: { id: threadId, cwd: "/checkout" },
        history: {
            data: [
                {
                    id: "turn-1",
                    status: "completed",
                    items: [
                        { type: "userMessage", content: [{ type: "text", text: marker }] },
                        { type: "agentMessage", text: "isolated echo" },
                    ],
                },
            ],
            nextCursor: null,
        },
        requests: [{ input: [{ content: [{ text: marker }] }] }],
        desktopLog: [success("thread/start"), success("turn/start")].join("\n"),
    };
}

test("an ordinary native first send requires one matching host turn and provider request", () => {
    const proof = sample();
    assert.equal(assertFirstTurn(proof).turnId, "turn-1");
    for (const alter of [
        (s) => {
            s.thread.id = "different";
        },
        (s) => {
            s.history.nextCursor = "more";
        },
        (s) => {
            s.history.data[0].status = "inProgress";
        },
        (s) => {
            s.history.data[0].items[0].content[0].text = "missing";
        },
        (s) => s.history.data.push(s.history.data[0]),
        (s) => s.history.data[0].items.push(s.history.data[0].items[0]),
        (s) => s.history.data[0].items.pop(),
        (s) => s.requests.pop(),
        (s) => s.requests.push(s.requests[0]),
        (s) => {
            s.desktopLog += `\n${success("turn/start")}`;
        },
        (s) => {
            s.desktopLog += `\n${success("thread/start")}`;
        },
        (s) => {
            s.desktopLog = s.desktopLog.replaceAll(threadId, "different");
        },
        (s) => {
            s.desktopLog = s.desktopLog.replace("errorCode=null", "errorCode=1");
        },
    ]) {
        const changed = sample();
        alter(changed);
        assert.throws(() => assertFirstTurn(changed), assert.AssertionError);
    }
});

test("an unsent draft issues neither native starts nor a model request", () => {
    assertUnsent([], success("thread/list"));
    for (const method of ["thread/start", "turn/start"])
        assert.throws(() => assertUnsent([], success(method)), assert.AssertionError);
    assert.throws(() => assertUnsent(sample().requests, ""), assert.AssertionError);
});
