import assert from "node:assert/strict";

export const heldQuestion = {
    codex_request_user_input: {
        request_id: "q",
        status: "pending",
        question_ids: ["a"],
        is_blocking: true,
    },
    content_references: [
        {
            type: "client_defined_widget",
            category: "ask_user_input_v2",
            start_idx: 0,
            end_idx: 1,
            matched_text: "q",
            data: { questions: [{ question: "a", type: "free_text", free_text_placeholder: "a" }] },
        },
    ],
};

const positives = [
    "normal",
    "work",
    "missing",
    "workMissing",
    "noFlag",
    "noStop",
    "two",
    "switch",
    "switchMissed",
    "retry",
    "regenerate",
    "resume",
    "nomarker",
];
const waits = ["question", "datedWait", "async", "approval"];
const open = ["clearedHandoff", "inPlaceHandoff", "status", "partial", "cancel", "error"];
export const scenarios = [...positives, ...waits, ...open];

export function rounds(mode) {
    return ["two", "retry", "regenerate"].includes(mode) ? 2 : 1;
}

export async function navigate(path) {
    const shell = document.querySelector("[data-app-shell-workspace]");
    const key = Object.keys(shell).find((name) => name.startsWith("__reactFiber$"));
    for (let node = shell[key]; node; node = node.return) {
        const router = node.memoizedProps?.value?.router;
        if (!router?.navigate) continue;
        if (path !== undefined) await router.navigate(path);
        return router.state.location.pathname;
    }
    throw Error("native router unavailable");
}

export function transport(mode) {
    const { scope, atoms, stream, get, row } = window.lab;
    const old = window.previousStream;
    const attempt = scope.get(window.lab.attempt, row.threadId);
    if (old?.id === row.threadId) {
        old.stream.options.onComplete({ requestId: old.stream.requestId, reason: "done" });
        if (get("LT") !== stream.requestId || attempt === old.attempt)
            throw Error("attempt not replaced");
    }
    window.previousStream = { id: row.threadId, attempt, stream };
    if (mode === "switchMissed") {
        window.dropped = {};
        window.dropUntilExit = () => scope.get(atoms.LT, row.threadId) != null;
    }
    return attempt;
}

function question() {
    const { get, event, message } = window.lab;
    const answer = message("user", get("Od"), null);
    answer.metadata.is_visually_hidden_from_conversation = true;
    answer.metadata.codex_request_user_input_response = { request_id: "q" };
    event({ type: "message", message: answer });
    event({ type: "message", message: message("assistant", get("Od"), false) });
}

function interrupt(mode) {
    const { scope, row, stream } = window.lab;
    const { options, requestId } = stream;
    if (mode === "cancel") {
        window.lab.cancel(scope, row.threadId);
        options.onComplete({ requestId, reason: "aborted" });
    } else
        options.onError({
            type: "fetch-stream-error",
            requestId,
            error: "fixture",
            errorCode: "fixture_denied",
            responseStatus: 400,
            canRetry: false,
        });
}

function output({ mode, widget }) {
    const { get, message, event } = window.lab;
    const reply = message("assistant", get("Od"), true);
    if (["work", "workMissing", "noFlag"].includes(mode)) delete reply.metadata.is_complete;
    if (["work", "workMissing", "noStop"].includes(mode)) delete reply.metadata.finish_details;
    if (["missing", "workMissing"].includes(mode)) delete reply.update_time;
    if (mode === "partial") reply.metadata.is_complete = false;
    if (mode === "datedWait") reply.update_time = Date.now() / 1000;
    if (["question", "datedWait"].includes(mode)) Object.assign(reply.metadata, widget);
    if (mode === "async")
        reply.metadata.codex_request_user_input_async = {
            item_id: "item",
            questions: [{ title: "choose" }],
        };
    if (mode === "approval") {
        reply.author = { role: "tool", name: "fixture" };
        reply.channel = "commentary";
        reply.recipient = "assistant";
        const target = { target_message_id: reply.id };
        const actions = [
            { type: "allow", allow: target },
            { type: "deny", deny: target },
        ];
        reply.metadata.jit_plugin_data = {
            from_server: { type: "confirm_action", body: { actions, operation: "fixture" } },
        };
    }
    if (mode === "inPlaceHandoff") {
        reply.id = get("Od");
        reply.metadata.parent_id = get("Jv")[reply.id].parent;
    }
    event({ type: "message", message: reply });
    return reply.id;
}

function handoff(mode) {
    const { get, message, event } = window.lab;
    const partial = message("assistant", get("Od"), false);
    if (mode === "inPlaceHandoff") event({ type: "message", message: structuredClone(partial) });
    partial.metadata.trigger_async_ux = true;
    event({ type: "message", message: partial });
}

export async function reply(app, read, id, mode) {
    if (["cancel", "error"].includes(mode)) {
        await app.call(interrupt, mode);
        return {};
    }
    if (["clearedHandoff", "inPlaceHandoff"].includes(mode)) await app.call(handoff, mode);
    if (mode === "resume") {
        await app.call(output, { mode: "question", widget: heldQuestion });
        const waiting = await read(id);
        assert.equal(waiting.execution, "blocked");
        assert.equal(waiting.archive, true);
        assert.equal(waiting.dispatch, true);
        await app.call(question);
        assert.equal((await read(id)).execution, "in_progress");
    }
    const answer = await app.call(output, { mode, widget: heldQuestion });
    if (mode === "status") await app.evaluate('lab.event({type:"async-status", asyncStatus:7})');
    if (mode !== "nomarker") await app.evaluate('lab.event({type:"complete"})');
    return { answer };
}

export function close() {
    const { requestId, options } = window.lab.stream;
    const closed = performance.now();
    options.onComplete({ requestId, reason: "done" });
    window.dropUntilExit = null;
    return closed;
}

export function grade({
    mode,
    round,
    first,
    attempt,
    answer,
    closed,
    running,
    trace,
    before,
    early,
    after,
}) {
    const expected = positives.includes(mode);
    const final = trace.at(-1);
    const reviews = trace.filter((e) => e.execution === "review");
    for (const verified of reviews) {
        assert.equal(verified.request, first.request);
        assert.equal(verified.attempt, attempt);
        assert.equal(verified.turn, first.input);
        assert.equal(verified.reply, answer);
        assert.equal(verified.time, null);
    }
    const current = after.turn === first.input && answer && after.key?.includes(answer);
    const prod = Boolean(current && after.execution === "review");
    const candidate = final?.execution === "review";
    const fork = round > 0 && ["retry", "regenerate"].includes(mode);
    assert.equal(prod, expected, JSON.stringify({ mode, round, after }));
    if (fork) {
        assert.equal(running.execution, "in_progress");
        assert.equal(running.state, "in_progress");
        assert.equal(before.state, "in_progress");
        assert.equal(early.state, "in_progress");
        assert.equal(after.inputVersion, 1);
        assert.equal(after.version, running.version + 1);
    }
    if (prod) {
        assert.equal(after.at, null);
        assert.equal(early.execution, undefined);
        assert.equal(after.state, "review");
    }
    assert.equal(
        candidate,
        expected && !fork && !["switchMissed", "nomarker", "resume"].includes(mode),
        JSON.stringify({ mode, round, final }),
    );
    if (waits.includes(mode)) {
        assert.equal(after.execution, "blocked");
        assert.equal(final?.execution, "blocked");
    }
    const premature = Boolean(before.execution === "review" && before.key?.includes(answer));
    const wrongArchive = [before, early, after].some((e) => !e.dispatch || !e.archive);
    assert.equal(wrongArchive, false, JSON.stringify({ mode, round, before, early, after }));
    const earlyCandidate = reviews.some((e) => e.at < closed);
    assert(!premature && !wrongArchive && !earlyCandidate);
    return { expected, prod, candidate, premature: !!premature, earlyCandidate, wrongArchive };
}
