import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyRecord } from "./activity.js";
import type { CloudActivity } from "./cloud-activity.js";
import { cloudManagementState, decideCloudWrite, observeCloudRecord } from "./lifecycle.js";
import type { CardRecord } from "./session-record.js";

function activity(
    turnId: string,
    at: number | null,
    terminal = false,
    ancestors: string[] = [],
): CloudActivity {
    const state = terminal ? "review" : "in_progress";
    return {
        turnId,
        ancestors,
        replyAt: null,
        phase: {
            turnId,
            state,
            key: JSON.stringify([turnId, state, []]),
            terminal,
            at,
            reason: "",
        },
    };
}
function observe(record: CardRecord, next: CloudActivity) {
    return observeCloudRecord(record, next, 1000) ?? record;
}

test("a legacy cloud record keeps known input times and checks late evidence against available clocks", () => {
    const turnId = crypto.randomUUID();
    const message = crypto.randomUUID();
    const running = { ...observe(emptyRecord, activity(turnId, 10)) };
    delete running.cloudInputAt;
    const reply = activity(turnId, 26, true);
    assert(reply.phase);
    reply.phase.key = JSON.stringify([turnId, "review", ["message", message]]);
    reply.replyAt = 26;
    const saved = observe(running, reply);
    assert.equal(saved.cloudInputAt, 10);
    const late: CloudActivity = {
        turnId,
        phase: null,
        promptAt: 10,
        replyAt: null,
        handoff: true,
        handoffMessage: message,
        handoffMessageCreatedAt: 15,
    };
    assert.equal(observe(saved, { ...late, promptAt: 11 }), saved);
    const legacy = { ...saved };
    delete legacy.cloudInputAt;
    assert.equal(observe(legacy, { ...late, promptAt: 20 }), legacy);
    assert.equal(observe(legacy, { ...late, handoffMessageCreatedAt: 27 }), legacy);
    assert.equal(observe(legacy, late).cloudHandoffTurn, turnId);
    const next = activity(crypto.randomUUID(), 50, false, [turnId, message]);
    const successor = observe(saved, { ...next, promptAt: 50 });
    assert.equal(successor.cloudInputAt, 50);
    assert.equal(observe(successor, late), successor);
});

const choose = (before: CardRecord, state: string) =>
    decideCloudWrite(before, "key", { kind: "place", at: 100, state });

test("directory placement never manufactures termination and every cloud choice retains the running phase", () => {
    assert.equal(cloudManagementState(emptyRecord), "review");
    const running = observe(emptyRecord, activity("one", 50));
    for (const state of ["blocked", "in_progress", "review", "deferred"]) {
        const manual = choose(running, state);
        assert.equal(cloudManagementState(manual), state);
        assert.equal(manual.execution, running.execution);
        assert.equal(observe(manual, activity("one", 50)), manual);
        for (const at of [null, 80, 100, 150]) {
            const late = observe(manual, activity("one", at, true));
            assert.equal(cloudManagementState(late), state);
            assert.equal(late.execution?.terminal, true);
            assert.equal(late.manual, true);
        }
        assert.equal(observe(manual, activity("two", 101, false, ["one"])).manual, false);
        assert.equal(observe(manual, activity("two", 99, false, ["one"])).manual, true);
        assert.equal(observe(manual, activity("other", 110)).manual, true);
    }
    assert.throws(() => choose(running, "completed"));
});
test("a historical choice survives an old first observation and late duplicate terminal timestamps", () => {
    const manual = choose(emptyRecord, "blocked");
    const old = observe(manual, activity("one", 90, true));
    assert.equal(cloudManagementState(old), "blocked");
    assert.equal(observe(old, activity("one", 110, true)), old);
    assert.equal(
        cloudManagementState(observe(old, activity("two", 120, false, ["one"]))),
        "in_progress",
    );
    assert.equal(cloudManagementState(observe(manual, activity("one", null, true))), "blocked");
});

test("legacy deferral must not be cleared by an earlier phase reloaded after upgrade", () => {
    const prior = observe(emptyRecord, activity("one", 50, true));
    const legacy = {
        ...prior,
        manual: true,
        decision: "defer" as const,
        selectedAt: 100,
        note: "old",
        priority: "high" as const,
    };
    const early = observe(legacy, activity("two", 70, false, ["one"]));
    assert.equal(cloudManagementState(early), "deferred");
    assert.equal(early.execution?.turnId, "two");
    const next = observe(early, activity("two", 110, true));
    assert.equal(cloudManagementState(next), "deferred");
    assert.equal(next.priority, "high");
    assert.equal(next.note, "old");
});

test("a late timestamp completes only the same verified terminal message without moving a manual choice", () => {
    function reply(at: number | null, message = "answer"): CloudActivity {
        const result = activity("turn", at, true);
        assert.ok(result.phase);
        result.phase.key = JSON.stringify(["turn", "review", ["message", message]]);
        result.replyAt = at;
        return result;
    }
    const original = observe(observe(emptyRecord, activity("turn", 50)), reply(null));
    assert.equal(original.execution?.at, null);
    for (const before of [original, choose(original, "deferred")]) {
        const dated = observe(before, reply(150));
        assert.deepEqual(dated, {
            ...before,
            execution: { ...before.execution, at: 150 },
            cloudPhaseAt: 150,
            version: before.version + 1,
        });
        assert.equal(observe(dated, reply(150)), dated);
        assert.equal(observe(dated, reply(150.001)), dated);
        assert.equal(observe(before, reply(40)), before);
        assert.equal(observe(before, reply(150, "other")), before);
        assert.equal(observe(before, { ...reply(150), replyAt: 149 }), before);
        const invalidated = { ...before, cloudPhaseInvalidated: true as const };
        assert.equal(observe(invalidated, reply(150)), invalidated);
    }
});

test("only a verified later prompt orders an undated or late first result after a manual choice", () => {
    const running = observe(emptyRecord, activity("old", 50));
    const manual = choose(running, "deferred");
    function completion(turnId: string, promptAt: number, at: number | null, ancestors: string[]) {
        const result = activity(turnId, at, true, ancestors);
        assert(result.phase);
        result.phase.key = JSON.stringify([turnId, "review", ["message", "final"]]);
        result.promptAt = promptAt;
        if (at === null) result.verifiedReply = "final";
        result.replyAt = at;
        return decideCloudWrite(manual, "key", { kind: "observe", activity: result, since: 500 });
    }
    for (const at of [null, 150]) {
        const old = completion("old", 50, at, []);
        assert.equal(cloudManagementState(old), "deferred");
        assert.equal(old.execution?.at, at);
        assert.equal(old.selectedAt, 100);
        assert.equal(completion("old", 120, at, []).manual, true);
        assert.equal(completion("later", 100, at, ["old"]).manual, true);
        assert.equal(completion("fork", 101, at, []), manual);
        const later = completion("later", 101, at, ["old"]);
        assert.equal(cloudManagementState(later), "review");
        assert.equal(later.execution?.at, at);
        assert.equal(later.manual, false);
        assert.equal(observe(later, activity("old", 200, true)), later);
    }
});
