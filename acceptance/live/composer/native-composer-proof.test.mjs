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
                        {
                            type: "userMessage",
                            clientId: "message",
                            content: [{ type: "text", text: marker }],
                        },
                        { type: "agentMessage", text: "isolated echo" },
                    ],
                },
            ],
            nextCursor: null,
        },
        requests: [{ input: [{ role: "user", content: [{ type: "input_text", text: marker }] }] }],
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

test("native title generation cannot count as a first user turn or hide a duplicate", () => {
    const proof = sample();
    const title = {
        input: [
            {
                role: "user",
                content: [
                    {
                        type: "input_text",
                        text: `Make a title for the prompt.\nUser prompt:\n${marker}`,
                    },
                ],
            },
        ],
    };
    proof.requests.unshift(title);
    assert.equal(assertFirstTurn(proof).turnId, "turn-1");
    proof.requests.push(proof.requests[1]);
    assert.throws(() => assertFirstTurn(proof), assert.AssertionError);
    proof.requests = [title];
    assert.throws(() => assertFirstTurn(proof), assert.AssertionError);
});

test("an unsent draft issues neither native starts nor a model request", () => {
    assertUnsent([], success("thread/list"));
    for (const method of ["thread/start", "turn/start"])
        assert.throws(() => assertUnsent([], success(method)), assert.AssertionError);
    assert.throws(() => assertUnsent(sample().requests, ""), assert.AssertionError);
});

test("an unmaterialized project draft can precede one worktree owner but never another turn", () => {
    const receipt = sample();
    const prepared = success("thread/start");
    receipt.desktopLog = `${prepared}\n${receipt.desktopLog}`;
    assert.throws(() => assertFirstTurn(receipt), assert.AssertionError);
    receipt.draft = receipt.threadId;
    assert.throws(() => assertFirstTurn(receipt), assert.AssertionError);
    receipt.draft = "00000000-0000-0000-0000-000000000456";
    assertUnsent([], prepared, receipt.draft);
    assert.equal(assertFirstTurn(receipt).turnId, "turn-1");
    receipt.desktopLog += `\n${success("turn/start")}`;
    assert.throws(() => assertFirstTurn(receipt), assert.AssertionError);
    assert.throws(() => assertUnsent([], receipt.desktopLog, receipt.draft), assert.AssertionError);
});

test("native attachments must reach the host and retain their bytes at the model", () => {
    const proof = sample();
    const file = "/home/tester/composer-fixture.txt";
    const path = "/tmp/clipboard.png";
    const png = "AQID";
    proof.attachments = { file, png };
    const content = proof.history.data[0].items[0].content;
    content[0].text = `${file}\n${path}\n${marker}`;
    content.push({ type: "localImage", path });
    const request = proof.requests[0];
    request.model = "gpt-6.1-sol";
    request.reasoning = { effort: "medium" };
    request.input[0].content[0].text = content[0].text;
    request.input[0].content.push({
        type: "input_image",
        image_url: `data:image/png;base64,${png}`,
    });
    assert.equal(assertFirstTurn(proof).turnId, "turn-1");
    proof.attachments.png = "AA==";
    assert.throws(() => assertFirstTurn(proof), assert.AssertionError);
    proof.attachments.png = png;
    content.pop();
    assert.throws(() => assertFirstTurn(proof), assert.AssertionError);
});
