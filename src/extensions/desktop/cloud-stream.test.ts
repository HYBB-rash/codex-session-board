import assert from "node:assert/strict";
import { test } from "node:test";
import {
    cloudActivity,
    isLoadedCloudActivity,
    isUndatedCloudCompletion,
} from "../cloud-activity.js";
import { observeStream, resolveReply, startStream } from "./cloud-stream.js";

function attempt(epoch: unknown = crypto.randomUUID()) {
    const turn = crypto.randomUUID(),
        reply = crypto.randomUUID(),
        id = crypto.randomUUID();
    const answer = {
        id: reply,
        author: { role: "assistant" },
        status: "finished_successfully",
        end_turn: true,
        recipient: "all",
        channel: "final",
        content: { parts: ["ok"] },
        update_time: null,
        metadata: { is_complete: true, finish_details: { type: "stop" } },
    };
    const mapping = {
        [turn]: { message: { id: turn, author: { role: "user" }, create_time: 1 } },
        [reply]: { message: answer, parent: turn },
    };
    const values: Record<string, unknown> = {
        Jv: mapping,
        Od: turn,
        LT: id,
        R1: epoch,
        fY: { promptMessageId: turn, requestId: turn, isTemporaryChat: false, retryPending: false },
        H: true,
        Dm: { [turn]: { isOptimistic: false, omittedErrorChildCount: 0 } },
        r4: null,
        iU: null,
        Wb: false,
        HZ: null,
        gh: null,
    };
    const read = (key: string) => values[key];
    const bound = startStream(read, turn);
    assert(bound);
    Object.assign(values, { Od: reply });
    assert(observeStream(read, bound, turn));
    Object.assign(values, {
        LT: null,
        H: false,
        xG: false,
        F1: "idle",
        MS: id,
        rG: { streamRequestId: id, status: "completed" },
        i4: { requestId: id, result: "completed" },
    });
    const current = () => cloudActivity({ mapping, current_node: reply }, false);
    const pending = current();
    assert(pending?.pendingReply);
    return {
        answer,
        turn,
        values,
        bound,
        read,
        pending,
        resolve: () => resolveReply(read, pending, current(), bound),
    };
}

test("only two matching readbacks of the bound input, request and selected final can confirm an undated reply", (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 10000 });
    const { turn, values, bound, read, pending, resolve, answer } = attempt();
    assert.equal(resolveReply(read, pending, null).phase, null);
    assert.equal(resolve().checkingReply, true);
    t.mock.timers.tick(1200);
    const confirmed = resolve();
    assert(isUndatedCloudCompletion(confirmed));
    assert(!isLoadedCloudActivity(confirmed, { turnId: turn, terminal: true }));
    for (const key of Object.keys(values)) {
        const original = values[key];
        delete values[key];
        assert.equal(resolve().phase, null, key);
        values[key] = original;
    }
    for (const overrides of [
        { MS: crypto.randomUUID() },
        { rG: { status: "interrupted", streamRequestId: bound.id } },
        { i4: { requestId: bound.id, result: "cancelled" } },
        { LT: crypto.randomUUID() },
        { xG: true },
        { r4: 7 },
    ]) {
        const source: Record<string, unknown> = { ...values, ...overrides };
        assert.equal(resolveReply((k) => source[k], pending, null, bound).phase, null);
    }
    Object.assign(answer, { update_time: 5 });
    const dated = resolve();
    assert(isLoadedCloudActivity(dated, { turnId: turn, terminal: true }));
    assert.equal(dated.phase.key, confirmed.phase.key);
    assert.equal(dated.phase.at, 5);
});

test("a contradictory intermediate read restarts verification of the same untimed message", (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 10000 });
    const { values, resolve, bound } = attempt();
    assert.equal(resolve().checkingReply, true);
    t.mock.timers.tick(1100);
    Object.assign(values, { MS: crypto.randomUUID() });
    assert.equal(resolve().phase, null);
    Object.assign(values, { MS: bound.id });
    assert.equal(resolve().checkingReply, true);
    t.mock.timers.tick(1100);
    assert(isUndatedCloudCompletion(resolve()));
});

test("absent or malformed attempt identity cannot establish undated success", (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 10000 });
    for (const value of [null, "", {}, "not-an-attempt"]) {
        const { resolve } = attempt(value);
        resolve();
        t.mock.timers.tick(1100);
        assert.equal(resolve().phase, null);
    }
});
