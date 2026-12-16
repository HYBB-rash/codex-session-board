import assert from "node:assert/strict";
import { test } from "node:test";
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
        uh: null,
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
            { uh: "tpp" },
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
