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

test("missing optional completion fields need two successful native checks for the same bound output", (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 10000 });
    for (const fields of [
        ["is_complete"],
        ["finish_details"],
        ["is_complete", "finish_details"],
        ["update_time"],
        ["is_complete", "finish_details", "update_time"],
    ]) {
        const { answer, bound, resolve } = attempt();
        for (const key of fields)
            Reflect.deleteProperty(key === "update_time" ? answer : answer.metadata, key);
        assert.equal(resolve().phase, null);
        t.mock.timers.tick(1200);
        let selected = answer.id;
        bound.nativeSuccess = (reply) => selected === reply;
        assert.equal(resolve().checkingReply, true);
        t.mock.timers.tick(1200);
        selected = crypto.randomUUID();
        assert.equal(resolve().phase, null);
        selected = answer.id;
        assert.equal(resolve().checkingReply, true);
        t.mock.timers.tick(1200);
        const confirmed = resolve();
        assert(isUndatedCloudCompletion(confirmed));
        assert.equal(confirmed.verifiedReply, answer.id);
    }
});

test("native message success cannot override contradictory fields or missing request receipts", (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 10000 });
    for (const patch of [
        { metadata: { is_complete: false } },
        { metadata: { is_complete: null } },
        { metadata: { finish_details: { type: "interrupted" } } },
        { metadata: { finish_details: { type: "length" } } },
        { metadata: { finish_details: null } },
        { metadata: { trigger_async_ux: true } },
        { metadata: { async_source: "background" } },
        { metadata: { clientOnlyMessage: true } },
        { metadata: {}, update_time: "invalid" },
        { metadata: {}, update_time: 0 },
    ]) {
        const { answer, bound, resolve } = attempt();
        bound.nativeSuccess = () => true;
        Object.assign(answer, patch);
        assert.equal(resolve().checkingReply, undefined);
        t.mock.timers.tick(1200);
        assert.equal(resolve().phase, null);
    }
    for (const key of ["rG", "i4", "MS", "R1", "Dm", "fY"]) {
        const { answer, values, bound, resolve } = attempt();
        bound.nativeSuccess = () => true;
        Object.assign(answer, { metadata: {} });
        delete values[key];
        assert.equal(resolve().checkingReply, undefined, key);
        t.mock.timers.tick(1200);
        assert.equal(resolve().phase, null, key);
    }
});

test("an unread marker neither certifies completion nor conflicts with verified output", (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 10000 });
    const { values, resolve } = attempt();
    Object.assign(values, { r4: 4 });
    assert.equal(resolve().checkingReply, true);
    t.mock.timers.tick(1200);
    assert(isUndatedCloudCompletion(resolve()));
    for (const status of [0, 1, 2, 3, 5, 6, 7, 8, undefined]) {
        Object.assign(values, { r4: status });
        assert.equal(resolve().phase, null);
    }
    Object.assign(values, { r4: 4 });
    Object.assign(values, { H: true });
    assert.equal(resolve().phase, null);
    Object.assign(values, { H: false, MS: null });
    assert.equal(resolve().phase, null);
});

for (const gap of ["unobserved output", "absent marker"]) {
    function incomplete() {
        const trial = attempt();
        const { bound, values, answer } = trial;
        if (gap === "unobserved output") delete bound.selected;
        else Object.assign(values, { MS: null });
        bound.nativeSuccess = (id) => id === answer.id;
        return trial;
    }

    test(`a closed request with ${gap} needs independent confirmation of its new reply`, (t) => {
        t.mock.timers.enable({ apis: ["Date"], now: 10000 });
        const { resolve, answer, bound } = incomplete();
        assert.equal(resolve().checkingReply, true);
        t.mock.timers.tick(1200);
        bound.nativeSuccess = () => false;
        assert.equal(resolve().phase, null);
        bound.nativeSuccess = (id) => id === answer.id;
        assert.equal(resolve().checkingReply, true);
        t.mock.timers.tick(1200);
        assert.equal(resolve().verifiedReply, answer.id);
    });

    test(`a closed request with ${gap} rejects live, stale and contradictory evidence`, (t) => {
        t.mock.timers.enable({ apis: ["Date"], now: 10000 });
        for (const patch of [
            { LT: crypto.randomUUID() },
            { H: true },
            { xG: true },
            { r4: 5 },
            { iU: crypto.randomUUID() },
            { stopping: true },
            { F1: "error" },
            { gh: {} },
            { i4: null },
            { rG: null },
            { MS: undefined },
            { MS: crypto.randomUUID() },
            { R1: crypto.randomUUID() },
            { Od: crypto.randomUUID() },
            { Wb: true },
            { HZ: {} },
        ]) {
            const { resolve, values } = incomplete();
            Object.assign(values, patch);
            assert.equal(resolve().checkingReply, undefined, Object.keys(patch).join());
            t.mock.timers.tick(1200);
            assert.equal(resolve().phase, null);
        }
    });

    test(`a closed request with ${gap} needs consistent selection and receipts`, (t) => {
        t.mock.timers.enable({ apis: ["Date"], now: 10000 });
        for (const change of ["both", "stale", "cancel", "stop", "native", "reply", "handoff"]) {
            const { resolve, values, bound, answer } = incomplete();
            if (change === "both") {
                delete bound.selected;
                Object.assign(values, { MS: null });
            }
            if (change === "stale") bound.selected = crypto.randomUUID();
            if (change === "native") delete bound.nativeSuccess;
            if (change === "cancel")
                Object.assign(values, { i4: { requestId: bound.id, result: "cancelled" } });
            if (change === "stop")
                Object.assign(values, {
                    i4: {
                        requestId: bound.id,
                        result: "completed",
                        stoppedResponse: { leafId: answer.id },
                    },
                });
            if (change === "reply")
                Object.assign(values, {
                    rG: {
                        streamRequestId: bound.id,
                        status: "completed",
                        terminalMessageId: crypto.randomUUID(),
                    },
                });
            if (change === "handoff") Object.assign(answer.metadata, { trigger_async_ux: true });
            assert.equal(resolve().checkingReply, undefined, change);
            t.mock.timers.tick(1200);
            assert.equal(resolve().phase, null, change);
        }
    });
}
