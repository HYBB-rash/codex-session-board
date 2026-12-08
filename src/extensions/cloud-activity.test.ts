import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudActivity } from "./cloud-activity.js";

const prompt = (id: string, at: number) => ({ id, author: { role: "user" }, create_time: at });
const answer = {
    id: "reply",
    author: { role: "assistant" },
    channel: "final",
    recipient: "all",
    status: "finished_successfully",
    end_turn: true,
    create_time: 12,
    update_time: 20,
    content: { parts: ["answer"] },
};

test("only a selected and completed answer supplies the reply timestamp", () => {
    const detail = {
        current_node: "retry",
        mapping: {
            first: { parent: null, message: prompt("first", 10) },
            answer: { parent: "first", message: answer },
            alternate: { parent: "first", message: { ...answer, update_time: 50 } },
            retry: { parent: "answer", message: prompt("retry", 30) },
        },
    };
    const current = cloudActivity(detail, true);
    assert.equal(current?.phase?.state, "in_progress");
    assert.equal(current?.phase?.at, 30);
    assert.equal(current?.replyAt, 20);
    assert.equal(cloudActivity(detail, false)?.phase, null);
    const successful = cloudActivity({ ...detail, current_node: "answer" }, false);
    assert.equal(successful?.phase?.state, "review");
    assert.equal(successful?.replyAt, 20);
});

test("a stopped turn remains blocked when a reasoning recap is its last message", () => {
    const detail = {
        current_node: "recap",
        mapping: {
            prompt: { parent: null, message: prompt("prompt", 30) },
            stopped: {
                parent: "prompt",
                message: {
                    author: { role: "assistant" },
                    metadata: { finish_details: { type: "interrupted", reason: "client_stopped" } },
                    update_time: 40,
                },
            },
            recap: {
                parent: "stopped",
                message: { ...answer, channel: null, content: { content_type: "reasoning_recap" } },
            },
        },
    };
    const status = cloudActivity(detail, false);
    assert.equal(status?.phase?.state, "blocked");
    assert.equal(status?.phase?.at, 40);
    assert.equal(status?.replyAt, null);
});

test("a completed reply needs a completion timestamp and a readable path", () => {
    const detail = {
        current_node: "answer",
        mapping: {
            first: { parent: null, message: prompt("first", 10) },
            answer: { parent: "first", message: { ...answer, update_time: null } },
        },
    };
    assert.equal(cloudActivity(detail, false)?.replyAt, null);
    assert.equal(cloudActivity({ ...detail, current_node: "missing" }, false), null);
});
