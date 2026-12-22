import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudConversation } from "../cloud-directory.js";
import { selectedPath } from "./cloud-bound-turns.js";
import { loadedBranchSignals } from "./cloud-loaded-activity.js";
import { idleReply, regeneration } from "./cloud-regeneration.js";
import { activeRequest, observeStream } from "./cloud-stream.js";

function fixture(resubmit = false) {
    const turn = crypto.randomUUID(),
        old = crypto.randomUUID(),
        attempt = crypto.randomUUID(),
        request = crypto.randomUUID(),
        submission = resubmit ? turn : crypto.randomUUID();
    const prompt = {
        id: turn,
        author: { role: "user" },
        status: "finished_successfully",
        create_time: 10,
    };
    const prior = {
        id: old,
        author: { role: "assistant" },
        channel: "final",
        status: "finished_successfully",
        end_turn: true,
        content: { parts: ["ok"] },
        update_time: 16,
    };
    const tree = {
        [turn]: { id: turn, message: prompt, children: [old], parent: null },
        [old]: { id: old, message: prior, children: [], parent: turn },
    };
    const initial = {
        R1: crypto.randomUUID(),
        LT: null,
        H: false,
        xG: false,
        Od: old,
        fl: true,
        uh: "tpp",
        zn: null,
        rG: { streamRequestId: crypto.randomUUID(), status: "completed" },
    };
    const state: Record<string, unknown> = { ...initial };
    const get = (key: string) => state[key];
    const previous = idleReply(get);
    assert(previous);
    const input = {
        requestId: submission,
        promptMessageId: turn,
        retryPending: false,
        isTemporaryChat: false,
    };
    Object.assign(state, {
        Jv: tree,
        Od: turn,
        LT: request,
        H: true,
        xG: true,
        R1: attempt,
        fY: input,
        Dm: resubmit ? { [turn]: { isOptimistic: false, omittedErrorChildCount: 0 } } : {},
        iU: null,
        gh: null,
        Wb: false,
        HZ: null,
        r4: null,
    });
    return {
        get,
        state,
        initial,
        turn,
        prior,
        attempt,
        request,
        input,
        prompt,
        previous,
        run: () => regeneration(get, previous),
    };
}
for (const resubmit of [false, true]) {
    test(`same-input ${resubmit ? "resubmission" : "native regeneration"} binds only on a fresh accepted attempt`, () => {
        const { run, turn, get, previous, request, attempt, input } = fixture(resubmit);
        const next = run();
        assert(next);
        assert.deepEqual(next.proof, { previous: previous.reply, request, attempt });
        if (!resubmit) assert.equal(activeRequest(get, turn), undefined);
        assert(observeStream(get, next.stream, turn));
        input.requestId = crypto.randomUUID();
        assert(!observeStream(get, next.stream, turn));
        input.promptMessageId = crypto.randomUUID();
        assert.equal(run(), undefined);
    });
    test("old attempts, changed ownership and missing or ambiguous input cannot authorize a retry", () => {
        const { state, run, initial, turn, prior, input, prompt } = fixture(resubmit);
        const active = { ...state };
        for (const patch of [
            { R1: initial.R1 },
            { LT: initial.rG.streamRequestId },
            { Od: initial.Od },
            { LT: null },
            { xG: false },
            { H: false },
            { Wb: true },
            { HZ: {} },
            { r4: 7 },
            { gh: {} },
            { iU: turn },
            { zn: "new" },
            { uh: null },
            { uh: "other" },
            { fl: false },
            { Dm: { [turn]: { isOptimistic: true, omittedErrorChildCount: 0 } } },
            { Dm: { [turn]: { isOptimistic: false, omittedErrorChildCount: 1 } } },
            { fY: { ...input, retryPending: true } },
            { fY: { ...input, isTemporaryChat: true } },
            { fY: { ...input, promptMessageId: crypto.randomUUID() } },
        ]) {
            Object.assign(state, active, patch);
            assert.equal(run(), undefined, JSON.stringify(patch));
        }
        Object.assign(state, active);
        prompt.status = "in_progress";
        assert.equal(run(), undefined);
        prompt.status = "finished_successfully";
        prior.status = "in_progress";
        assert.equal(run(), undefined);
    });
}

test("an observed retry excludes old answers but cannot erase a competing new branch", () => {
    const { run, turn, previous, prior } = fixture();
    const retry = run();
    assert(retry);
    const answer = crypto.randomUUID(),
        sibling = crypto.randomUUID(),
        old = previous.reply;
    const exchange = crypto.randomUUID(),
        outputTurn = crypto.randomUUID();
    const meta = { turn_exchange_id: exchange, turn_id: outputTurn, parent_id: sibling };
    const children = [old, answer];
    const context = {
        ...prior,
        id: sibling,
        author: { role: "assistant" },
        channel: null,
        recipient: "all",
        end_turn: null,
        content: { content_type: "model_editable_context" },
        metadata: { ...meta, parent_id: String(turn), is_visually_hidden_from_conversation: true },
    };
    const tree = {
        [turn]: { id: turn, children, message: { id: turn, create_time: 10 } },
        [old]: { id: old, parent: turn, children: [], message: prior },
        [answer]: {
            id: answer,
            parent: turn,
            children: [],
            message: { ...prior, id: answer, metadata: meta },
        },
        [sibling]: { id: sibling, parent: turn, children: [], message: context },
    };
    const current = () => selectedPath(tree, answer, turn, turn, retry);
    assert.equal(selectedPath(tree, answer, turn), undefined);
    assert.deepEqual(current()?.path, [answer]);
    assert.equal(selectedPath(tree, old, turn, turn, retry), undefined);
    children.push(sibling);
    assert.deepEqual(current()?.path, [answer]);
    for (const patch of [
        { parent_id: old },
        { turn_exchange_id: crypto.randomUUID() },
        { turn_id: crypto.randomUUID() },
        { trigger_async_ux: true },
        { is_visually_hidden_from_conversation: false },
    ]) {
        const original = context.metadata;
        context.metadata = { ...original, ...patch };
        assert.equal(current(), undefined);
        context.metadata = original;
    }
    children.push(crypto.randomUUID());
    assert.equal(current(), undefined);
    children.pop();
    context.content.content_type = "text";
    assert.equal(current(), undefined);
});

function resumedCatalog(change: string) {
    const { state, initial, attempt, previous } = fixture();
    const id = crypto.randomUUID();
    const active = { ...state };
    const row = cloudConversation(
        { conversation_id: id, conversation_origin: "tpp", is_archived: false, update_time: 18 },
        true,
    );
    Object.assign(state, initial, { jS: id, F1: "idle" });
    const atoms = Object.fromEntries(
        Object.keys(state).map((key) => [
            key,
            {
                get value() {
                    return state[key];
                },
            },
        ]),
    );
    const scope = { get: <T>(atom: { value: T }) => atom.value, set: undefined };
    const { bound } = loadedBranchSignals(scope, atoms);
    bound.retain(() => undefined);
    bound.signal(row.id, scope, false);
    bound.retain(() => undefined);
    bound.retain(() => row);
    if (change !== "unseen") bound.check({ ...row });
    if (change === "visit") {
        bound.clear();
        bound.retain(() => row);
    }
    Object.assign(state, { R1: attempt });
    bound.signal(row.id, scope, true);
    Object.assign(state, active, { F1: "streaming" });
    if (change === "project") Object.assign(state, { zn: "other" });
    if (change === "account") Object.assign(state, { jS: crypto.randomUUID() });
    if (change === "source") Object.assign(state, { uh: "other" });
    bound.signal(row.id, scope, true);
    assert.equal(bound.retry(row.id)?.proof.previous, change ? undefined : previous.reply);
}
test("a returning catalog verifies the idle reply before the next attempt replaces the selected node", () => {
    resumedCatalog("");
    for (const change of ["unseen", "visit", "project", "account", "source"])
        resumedCatalog(change);
});
