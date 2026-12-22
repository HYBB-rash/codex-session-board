import assert from "node:assert/strict";
import test from "node:test";
import { emptyRecord, type Phase, runtimePhase } from "./activity.js";
import { canUseHostPhase, decideHostWrite, hostAttention } from "./lifecycle.js";
import type { CardRecord } from "./session-record.js";

const source = {
    scope: "a".repeat(64),
    ledger: crypto.randomUUID(),
    thread: crypto.randomUUID(),
    epoch: crypto.randomUUID(),
    visit: crypto.randomUUID(),
    route: "local",
};

function fact(id: string, step: "run" | "wait" | NonNullable<Phase["termination"]>): Phase {
    const active = step === "run" || step === "wait";
    const activeFlags = step === "wait" ? ["waitingOnApproval"] : [];
    const status = active ? "inProgress" : step === "user-stop" ? "interrupted" : step;
    const phase = runtimePhase(
        active ? { type: "active", activeFlags } : { type: "idle" },
        { id, status, items: [] },
        active || step === "completed" ? undefined : step,
    );
    assert(phase);
    return { ...phase, observedOn: source };
}

function observe(record: CardRecord, phase: Phase) {
    return decideHostWrite(record, {
        kind: "observe",
        currentHead: true,
        orderedTurns: [phase.turnId],
        phase,
    });
}

function apply(record: CardRecord, evidence: Phase | "unverified", resume = false) {
    return decideHostWrite(record, {
        kind: "intent",
        currentHead: true,
        intent: resume ? "resume-automatic" : "defer",
        evidence,
        orderedTurns: typeof evidence === "object" ? [evidence.turnId] : [],
        scope: "position",
        reason: "later",
        at: 100,
    });
}

test("passive host activity changes the projection without publishing phase history", () => {
    for (const step of ["run", "wait", "run", "completed", "failed", "interrupted"] as const) {
        const phase = fact("first", step);
        assert.equal(observe(emptyRecord, phase), emptyRecord);
        assert.equal(hostAttention(emptyRecord, phase), phase.state);
    }
});

test("only a scoped, verified current head can replace a decision after a branch change", () => {
    const before: CardRecord = { ...emptyRecord, note: "keep", priority: "medium" };
    const done = fact("first", "completed");
    const chosen = apply(before, done);
    const next = fact("replacement", "run");
    const { observedOn: _source, ...unbound } = next;
    assert(!canUseHostPhase(next, chosen, [next.turnId]));
    assert(!canUseHostPhase(unbound, chosen, [next.turnId], true));
    assert(!canUseHostPhase(next, chosen, ["wrong"], true));
    assert(!canUseHostPhase(next, chosen, [next.turnId, next.turnId], true));
    assert(canUseHostPhase(next, chosen, [next.turnId], true));
    assert.equal(hostAttention(chosen, done), "deferred");
    assert.equal(hostAttention(chosen, next), "in_progress");
    assert.equal(observe(chosen, done), chosen);
    const taken = observe(chosen, next);
    assert.equal(taken.decision, undefined);
    assert.equal(taken.note, "keep");
    assert.equal(taken.priority, "medium");
    assert.equal(chosen.deferred?.reason, "later");
    assert.equal(observe(taken, next), taken);
    assert.equal(observe(taken, done), taken);
    assert.equal(hostAttention(taken, done), "review");
});

test("known terminal failures and stops can be deferred, unknown interruptions cannot", () => {
    for (const step of ["completed", "failed", "user-stop"] as const) {
        const phase = fact("native", step);
        const chosen = apply(emptyRecord, phase);
        assert.equal(hostAttention(chosen, phase), "deferred");
        assert.throws(() => apply(chosen, "unverified", true));
        const resumed = apply(chosen, phase, true);
        assert.equal(hostAttention(resumed, phase), phase.state);
        assert.equal(resumed.decision, undefined);
    }
    for (const step of ["run", "wait", "interrupted"] as const)
        assert.throws(() => apply(emptyRecord, fact("native", step)));
});

test("a late stop receipt upgrades an interruption once and never reopens its turn", () => {
    const interrupted = fact("held", "interrupted");
    const stopped = fact("held", "user-stop");
    const old: CardRecord = {
        ...emptyRecord,
        version: 7,
        execution: interrupted,
        manual: true,
        decision: "defer",
        deferred: { sectionVersion: "old", reason: "keep" },
    };
    const confirmed = observe(old, stopped);
    assert.equal(confirmed.execution?.termination, "user-stop");
    assert.equal(confirmed.deferred?.reason, "keep");
    assert.equal(hostAttention(confirmed, stopped), "deferred");
    assert.equal(observe(confirmed, stopped), confirmed);
    assert.equal(observe(confirmed, interrupted), confirmed);
    assert.equal(observe(confirmed, fact("held", "run")), confirmed);
    assert.equal(observe(emptyRecord, stopped).execution?.termination, "user-stop");
});

test("the current head is local to the account, host ledger and thread across visits", () => {
    const chosen = apply(emptyRecord, fact("first", "completed"));
    const phase = fact("changed", "failed");
    for (const changed of [
        { scope: "b".repeat(64) },
        { ledger: crypto.randomUUID() },
        { thread: crypto.randomUUID() },
        { route: "untrusted" },
        { epoch: "" },
        { visit: "" },
    ]) {
        const other = { ...phase, observedOn: { ...source, ...changed } };
        assert.equal(observe(chosen, other), chosen);
        assert.throws(() => apply(chosen, other, true));
        assert.throws(() => apply(chosen, other));
    }
    const peer = {
        ...source,
        route: "remote-ssh:test",
        epoch: crypto.randomUUID(),
        visit: crypto.randomUUID(),
    };
    const confirmed = observe(chosen, { ...phase, observedOn: peer });
    assert.equal(confirmed.decision, undefined);
    assert.equal(hostAttention(confirmed, phase), "blocked");
});

test("an unanchored historical choice cannot adopt a different input on readback", () => {
    const old: CardRecord = {
        ...emptyRecord,
        legacyPlacement: "deferred",
        deferred: { sectionVersion: "old", reason: "later" },
        inputKey: '["current",["message"]]',
    };
    const current = fact("current", "completed");
    assert.equal(hostAttention(old, current), "review");
    assert.equal(observe(old, current), old);
    assert.equal(hostAttention({ ...old, manualTurnId: current.turnId }, current), "deferred");
    const taken = observe(old, fact("new", "run"));
    assert.equal(taken.legacyPlacement, undefined);
    assert.equal(hostAttention(taken, current), "review");
});
