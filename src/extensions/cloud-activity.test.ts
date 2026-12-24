import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudIssue } from "../i18n/wire/cloud.js";
import { cloudActivity, cloudArchiveTranscript } from "./cloud-activity.js";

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
const serverError = {
    ...answer,
    id: "failure",
    create_time: 40,
    update_time: null,
    metadata: { finish_details: { type: "interrupted", reason: "server_error" } },
};

test("an archive transcript exposes only visible text on the selected branch", () => {
    const content = (text: string) => ({
        content_type: "text",
        parts: [text, { attachment: true }],
    });
    const node = (parent: string | null, message: unknown) => ({ parent, message });
    const reply = (text: string) => ({ ...answer, content: content(text) });
    const transcript = cloudArchiveTranscript({
        current_node: "final",
        mapping: {
            root: node(null, null),
            prompt: node("root", { ...prompt("prompt", 10), content: content("Question") }),
            analysis: node("prompt", { ...reply("Internal"), channel: "analysis" }),
            hidden: node("analysis", {
                ...reply("Hidden"),
                metadata: { is_visually_hidden_from_conversation: true },
            }),
            alternative: node("prompt", reply("Other branch")),
            final: node("hidden", reply("Answer")),
        },
    });
    assert.deepEqual(transcript, {
        turns: [
            {
                id: "prompt",
                messages: [
                    { id: "prompt", role: "userMessage", text: "Question" },
                    { id: "reply", role: "agentMessage", text: "Answer" },
                ],
            },
        ],
    });
    assert.throws(() => cloudArchiveTranscript({ current_node: "missing", mapping: {} }), {
        message: cloudIssue.missingRecord,
    });
});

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
    assert.equal(successful?.promptAt, 10);
    assert.equal(successful?.replyAt, 20);
});

test("an interruption without a verified cause yields no phase even after a reasoning recap", () => {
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
    assert.deepEqual(status, {
        turnId: "prompt",
        promptAt: 30,
        ancestors: [],
        phase: null,
        replyAt: null,
        unattributedInterruptionAt: 40,
    });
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

test("a visible assistant server interruption blocks the current turn and keeps the earlier reply time", () => {
    const detail = {
        current_node: "failure",
        mapping: {
            first: { parent: null, message: prompt("first", 10) },
            answer: { parent: "first", message: answer },
            retry: { parent: "answer", message: prompt("retry", 30) },
            failure: { parent: "retry", message: { ...serverError, update_time: 45 } },
            otherBranch: { parent: "retry", message: { ...answer, update_time: 50 } },
        },
    };
    const failed = cloudActivity(detail, false);
    assert.equal(failed?.phase?.state, "blocked");
    assert.equal(failed?.phase?.terminal, true);
    assert.equal(failed?.phase?.at, 45);
    assert.equal(failed?.replyAt, 20);
    detail.mapping.failure.message = { ...serverError, update_time: 0 };
    assert.equal(cloudActivity(detail, false)?.phase?.at, 40);
    assert.equal(cloudActivity(detail, true)?.phase?.state, "in_progress");
    const recovered = cloudActivity({ ...detail, current_node: "otherBranch" }, false);
    assert.equal(recovered?.phase?.state, "review");
    assert.equal(recovered?.replyAt, 50);
});

test("tool failures and hidden response records do not terminate an otherwise unresolved round", () => {
    const detail = {
        current_node: "feedback",
        mapping: {
            user: { parent: null, message: prompt("user", 30) },
            tool: { parent: "user", message: { ...serverError, author: { role: "tool" } } },
            hidden: {
                parent: "tool",
                message: {
                    ...serverError,
                    metadata: {
                        ...serverError.metadata,
                        is_visually_hidden_from_conversation: true,
                    },
                },
            },
            feedback: {
                parent: "hidden",
                message: { ...answer, metadata: { post_response_feedback: {} } },
            },
        },
    };
    assert.deepEqual(cloudActivity(detail, false), {
        turnId: "user",
        promptAt: 30,
        ancestors: [],
        phase: null,
        replyAt: null,
    });
    const completed = { parent: "feedback", message: { ...answer, update_time: 50 } };
    const next = cloudActivity(
        { current_node: "completed", mapping: { ...detail.mapping, completed } },
        false,
    );
    assert.equal(next?.phase?.state, "review");
    assert.equal(next?.replyAt, 50);
});

test("newer unfinished output and inverted timestamps invalidate an older terminal reply", () => {
    const mapping = {
        user: { parent: null, message: prompt("turn", 10) },
        previous: { parent: "user", message: answer },
        latest: {
            parent: "previous",
            message: { ...answer, id: "new", status: "in_progress", end_turn: false },
        },
    };
    assert.equal(cloudActivity({ current_node: "latest", mapping }, false)?.phase, null);
    mapping.user.message.create_time = 30;
    assert.equal(cloudActivity({ current_node: "previous", mapping }, false)?.phase, null);
});

test("a final answer without a server timestamp remains a candidate until independent request verification", () => {
    const detail = {
        current_node: "reply",
        mapping: {
            user: { parent: null, message: prompt("user", 10) },
            reply: {
                parent: "user",
                message: {
                    ...answer,
                    update_time: null,
                    metadata: { is_complete: true, finish_details: { type: "stop" } },
                },
            },
        },
    };
    const pending = cloudActivity(detail, false);
    assert.equal(pending?.phase, null);
    assert.equal(pending?.pendingReply, "reply");
    assert.equal(pending?.replyAt, null);
    assert.equal(cloudActivity(detail, true)?.phase?.state, "in_progress");
});

test("structured input and tool approval requests block the selected turn even after a stream marker", () => {
    const input = {
        ...answer,
        metadata: {
            codex_request_user_input_async: { item_id: "item", questions: [{ title: "Input" }] },
        },
    };
    const approval = {
        ...answer,
        author: { role: "tool" },
        metadata: {
            jit_plugin_data: {
                from_server: {
                    type: "confirm_action",
                    body: { codex_mcp_elicitation: { kind: "mcpToolCall", status: "pending" } },
                },
            },
        },
    };
    for (const [waiting, message] of [
        ["input", input],
        ["approval", approval],
    ] as const) {
        const mapping = {
            user: { parent: null, message: prompt("user", 10) },
            reply: { parent: "user", message },
        };
        for (const running of [true, false]) {
            const pending = cloudActivity({ current_node: "reply", mapping }, running);
            assert.equal(pending?.waiting, waiting);
            assert.equal(pending?.phase?.state, "blocked");
            assert.equal(pending?.phase?.terminal, false);
            assert.equal(pending?.phase?.at, null);
        }
    }
});

test("a failure without any official time cannot enter the undated success path", () => {
    const activity = cloudActivity(
        {
            current_node: "error",
            mapping: {
                user: { parent: null, message: prompt("user", 10) },
                error: { parent: "user", message: { ...serverError, create_time: null } },
            },
        },
        false,
    );
    assert.equal(activity?.phase, null);
    assert.equal(activity?.unattributedInterruptionAt, null);
    assert.equal(activity?.pendingReply, undefined);
});
