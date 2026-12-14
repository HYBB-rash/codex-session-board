import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyRecord } from "../activity.js";
import { isLoadedCloudActivity } from "../cloud-activity.js";
import { cloudConversation } from "../cloud-directory.js";
import { cloudManagementState, decideCloudWrite } from "../lifecycle.js";
import { agreesWithDetail } from "./cloud-bound-turns.js";
import { readCurrentCloudActivity, reconcileLoadedBranch } from "./cloud-loaded-activity.js";
import { confirmedCloudArchiveTurn } from "./cloud-mutation.js";
import { isThreadId } from "./identity.js";

const question = {
    request_id: "q",
    status: "pending",
    question_ids: ["a"],
    is_blocking: true,
};
const widget = {
    type: "client_defined_widget",
    category: "ask_user_input_v2",
    data: { questions: [{ question: "a", type: "free_text", free_text_placeholder: "a" }] },
};
const target = { target_message_id: "wait" };
const actions = [
    { type: "allow", allow: target },
    { type: "deny", deny: target },
];
const mcp = { codex_mcp_elicitation: { kind: "mcpToolCall", status: "pending" } };
const confirm = (body: object) => ({ from_server: { type: "confirm_action", body } });
const cases = {
    question: { codex_request_user_input: question, content_references: [widget] },
    embedded: {
        content_references: [
            { ...widget, data: { ...widget.data, codex_request_user_input: question } },
        ],
    },
    async: { codex_request_user_input_async: { item_id: "item", questions: [{ title: "a" }] } },
    approval: { jit_plugin_data: confirm({ actions }) },
    mcp: { elicitation_metadata: { plugin_data: confirm(mcp) } },
};

function reply(update_time: number | null) {
    return {
        author: { role: "assistant" },
        status: "finished_successfully",
        channel: "final",
        recipient: "all",
        end_turn: true,
        content: { parts: ["reply"] },
        update_time,
        metadata: { is_complete: true, finish_details: { type: "stop" } },
    };
}

function branch(origin: string | null, update_time: number | null, role: string, metadata: object) {
    const id = crypto.randomUUID();
    assert(isThreadId(id));
    const turn = crypto.randomUUID();
    const answer = reply(update_time);
    const mapping: Record<
        string,
        { id: string; parent: string | null; children: string[]; message: object }
    > = {};
    const atoms = {
        jS: { value: id },
        H: { value: false },
        iU: { value: null },
        Od: { value: "" },
        Jv: { value: mapping },
        uh: { value: origin },
    };
    function append(key: string, message: object) {
        const parent = atoms.Od.value || null;
        if (parent) mapping[parent]?.children.push(key);
        mapping[key] = { id: key, parent, children: [], message: { ...message, id: key } };
        atoms.Od.value = key;
    }
    append(turn, { author: { role: "user" }, create_time: 10 });
    append("wait", { ...answer, author: { role }, metadata: { ...answer.metadata, ...metadata } });
    const reader = { get: <T>(atom: { value: T }) => atom.value };
    function read(running = false) {
        atoms.H.value = running;
        const row = cloudConversation(
            {
                conversation_id: id,
                conversation_origin: origin,
                is_archived: false,
                update_time: 25,
                mapping,
                current_node: atoms.Od.value,
                async_status: running ? 3 : null,
            },
            true,
        );
        const activity = readCurrentCloudActivity(reader, atoms, row.id);
        assert.equal(row.activity?.phase?.key, activity?.phase?.key);
        assert.equal(row.activity?.waiting, activity?.waiting);
        assert.equal(row.activity?.pendingReply, activity?.pendingReply);
        return row;
    }
    function clearRequest() {
        const { wait } = mapping;
        assert(wait);
        wait.message = { ...answer, id: "wait" };
    }
    return { read, append, turn, answer, clearRequest };
}

function response(name: string) {
    const metadata =
        name === "approval"
            ? { jit_plugin_data: { from_client: { type: "allow", target_message_id: "wait" } } }
            : name === "mcp"
              ? { codex_mcp_elicitation_response: { target_message_id: "wait" } }
              : name === "async"
                ? {}
                : { codex_request_user_input_response: { request_id: "q" } };
    const item = JSON.stringify({
        questionItemId: JSON.stringify(["request_user_input_async", "item", 0]),
        question: "a",
        answer: "ok",
    });
    return {
        author: { role: "user" },
        status: "finished_successfully",
        metadata: { ...metadata, is_visually_hidden_from_conversation: true },
        ...(name === "async" && {
            content: {
                parts: [
                    `<send_user_message_question_reply>${item}</send_user_message_question_reply>`,
                ],
            },
        }),
    };
}

for (const origin of [null, "tpp"]) {
    const source = origin ? "Work" : "Chat";
    for (const time of [null, 21]) {
        for (const [name, metadata] of Object.entries(cases)) {
            const approval = name === "approval" || name === "mcp";
            const mode = time && name === "question" ? "datedWait" : name;
            test(`${source} ${mode} (${time}) blocks the selected path and matching detail until handled`, () => {
                const { read, append, turn, answer } = branch(
                    origin,
                    time,
                    approval ? "tool" : "assistant",
                    metadata,
                );
                let record = emptyRecord;
                function observe(running = false) {
                    const row = read(running);
                    assert.equal(row.activity?.turnId, turn);
                    record = decideCloudWrite(record, "key", {
                        kind: "observe",
                        activity: row.activity,
                        since: 1,
                    });
                    return row;
                }
                for (const running of [false, true]) {
                    const waiting = observe(running);
                    assert.equal(waiting.activity?.waiting, approval ? "approval" : "input");
                    assert.equal(waiting.activity?.pendingReply, undefined);
                    assert.equal(cloudManagementState(record), "blocked");
                    assert.equal(record.execution?.terminal, false);
                    assert.equal(confirmedCloudArchiveTurn(waiting), undefined);
                }
                append("output", answer);
                assert.equal(observe().activity?.phase?.state, "blocked");
                append("response", response(name));
                assert.equal(observe(true).activity?.phase?.state, "in_progress");
                append("result", { ...answer, update_time: 25 });
                assert.equal(confirmedCloudArchiveTurn(observe())?.turnId, turn);
                assert.equal(cloudManagementState(record), "review");
                assert.equal(record.inputVersion, 1);
            });
        }
        test(`${source} clearedHandoff (${time}) vetoes both selected output and detail`, () => {
            const { read, append, answer } = branch(origin, time, "assistant", {
                trigger_async_ux: true,
            });
            append("output", answer);
            const row = read();
            assert.equal(row.activity?.phase, null);
            assert.equal(row.activity?.pendingReply, undefined);
            assert.equal(confirmedCloudArchiveTurn(row), undefined);
        });
    }
}

test("a stale wait can be superseded only by its matching response and subsequent output on the same turn", () => {
    for (const origin of [null, "tpp"]) {
        for (const [name, metadata] of Object.entries(cases)) {
            const approval = name === "approval" || name === "mcp";
            const { read, append, answer } = branch(
                origin,
                21,
                approval ? "tool" : "assistant",
                metadata,
            );
            const waiting = read().activity;
            assert(waiting?.waiting);
            append("output", answer);
            assert.equal(read().activity?.phase?.state, "blocked");
            const handled = response(name);
            append("optimistic", {
                ...handled,
                metadata: { ...handled.metadata, codex_optimistic_steering_user: true },
            });
            assert.equal(read().activity?.phase?.state, "blocked");
            append("response", handled);
            assert.equal(read().activity?.phase, null);
            assert.equal(read().activity?.pendingReply, undefined);
            assert.equal(confirmedCloudArchiveTurn(read()), undefined);
            append("result", { ...answer, update_time: 25 });
            const final = read().activity;
            assert(
                final &&
                    isLoadedCloudActivity(final, {
                        turnId: String(waiting.turnId),
                        terminal: true,
                    }),
            );
            assert(agreesWithDetail(waiting, final));
            assert.equal(reconcileLoadedBranch(waiting, final), final);
            const { responses, ...withoutResponses } = final;
            assert(responses);
            assert(!agreesWithDetail(waiting, { ...withoutResponses, resolvedRequests: [] }));
        }
    }
});

test("a response must follow its request and cover every question on the selected branch", () => {
    const many = { codex_request_user_input: { ...question, question_ids: ["a", "b"] } };
    const answer = (request_id: string, ...ids: string[]) => ({
        ...response("question"),
        metadata: {
            is_visually_hidden_from_conversation: true,
            codex_request_user_input_response: {
                request_id,
                answers: Object.fromEntries(ids.map((id) => [id, { answers: ["done"] }])),
            },
        },
    });
    for (const first of [
        answer("q", "a"),
        answer("other", "a", "b"),
        response("question"),
        answer("q"),
    ]) {
        const { read, append } = branch(null, 21, "assistant", many);
        append("first", first);
        append("duplicate", first);
        assert.equal(read().activity?.waiting, "input");
        append("complete", answer("q", "a", "b"));
        assert.equal(read(true).activity?.phase?.state, "in_progress");
    }
});

test("a cached question can be answered after its metadata disappears only by a later matching response", () => {
    const metadata = { ...cases.question };
    const { append, read, answer, clearRequest } = branch("tpp", 21, "assistant", metadata);
    const cached = read().activity;
    assert(cached);
    clearRequest();
    const wrong = response("question");
    const different = {
        ...wrong,
        metadata: { ...wrong.metadata, codex_request_user_input_response: { request_id: "other" } },
    };
    append("wrong", different);
    append("old", answer);
    const ignored = read().activity;
    assert(ignored?.phase?.terminal);
    assert(!agreesWithDetail(cached, ignored));
    append("correct", response("question"));
    append("result", answer);
    const final = read().activity;
    assert(final);
    assert(agreesWithDetail(cached, final));
    assert(
        !agreesWithDetail(cached, {
            ...final,
            responses: {
                messages: ["wait", "correct"],
                answers: [[JSON.stringify(["single", "q"]), 1]],
            },
        }),
    );
});
