import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyRecord } from "./activity.js";
import type { CloudActivity } from "./cloud-activity.js";
import {
    cloudManagementState,
    decideCloudWrite,
    observeCloudRecord,
    sameLifecycle,
} from "./lifecycle.js";
import type { CardRecord } from "./session-record.js";

const turn = crypto.randomUUID();
const previous = crypto.randomUUID();
const answer = crypto.randomUUID();
const retry = { previous, attempt: crypto.randomUUID(), request: crypto.randomUUID() };

function phase(reply?: string, at: number | null = reply ? 45 : 10, turnId: string = turn) {
    const state = reply ? "review" : "in_progress";
    const key = JSON.stringify([turnId, state, reply ? ["message", reply] : []]);
    return {
        turnId,
        promptAt: 10,
        ancestors: [],
        replyAt: reply ? at : null,
        phase: { turnId, state, key, at, terminal: !!reply, reason: "" },
        ...(reply && at === null && { verifiedReply: reply }),
    } satisfies CloudActivity;
}
function observe(record: CardRecord, activity: CloudActivity) {
    return observeCloudRecord(record, activity, 1) ?? record;
}
const saved = observe(emptyRecord, phase(previous, 25));
const running = { ...phase(), retry };
const finished = { ...phase(answer, null), retry };

test("a new attempt on the recorded reply supersedes its success without forging a new prompt", () => {
    const live = observe(saved, running);
    assert.equal(cloudManagementState(live), "in_progress");
    assert.equal(live.inputVersion, saved.inputVersion);
    assert.equal(observe(live, running), live);
    const closed = observe(live, finished);
    assert.equal(cloudManagementState(closed), "review");
    assert.equal(closed.execution?.key, finished.phase.key);
    assert.equal(closed.version, saved.version + 2);
    assert.equal(observe(closed, finished), closed);
    assert.equal(observe(closed, running), closed);
    assert.equal(observe(closed, phase(previous, 65)), closed);
    assert.equal(observe(closed, phase(answer)).execution?.at, 45);
    assert.equal(observe(saved, finished).execution?.key, finished.phase.key);
    assert.equal(observe(saved, phase(answer)), saved);
});

test("an in-flight retry survives reload and rejects old peer results or mismatched attempts", () => {
    const live = JSON.parse(JSON.stringify(observe(saved, running)));
    for (const stale of [
        phase(previous, 50),
        phase(answer, 90),
        { ...finished, retry: { ...retry, request: crypto.randomUUID() } },
        { ...finished, retry: { ...retry, attempt: crypto.randomUUID() } },
        { ...finished, retry: { ...retry, previous: crypto.randomUUID() } },
        { ...phase(previous, 70), retry },
        { ...finished, promptAt: 20 },
    ])
        assert.equal(observe(live, stale), live);
    assert.equal(observe(live, finished).execution?.key, finished.phase.key);
    assert.equal(observe(saved, { ...running, retry: { ...retry, previous: answer } }), saved);
    const manual = decideCloudWrite(saved, "id", { kind: "place", state: "blocked", at: 30 });
    const updated = observe(observe(manual, running), finished);
    assert.equal(cloudManagementState(updated), "blocked");
    assert.equal(updated.selectedAt, manual.selectedAt);
    assert.equal(updated.execution?.key, finished.phase.key);
    const other = { ...live };
    delete other.cloudRetry;
    assert(!sameLifecycle(live, other));
});

test("consecutive attempts require a new request and attempt on the last recorded result", () => {
    const closed = observe(saved, finished);
    const third = { previous: answer, attempt: crypto.randomUUID(), request: crypto.randomUUID() };
    for (const patch of [
        { attempt: retry.attempt },
        { request: retry.request },
        { previous },
        { attempt: "unknown" },
        { previous: turn },
    ]) {
        const next = { ...running, retry: { ...third, ...patch } };
        assert.equal(observe(closed, next), closed);
    }
    const newer = observe(closed, { ...running, retry: third });
    assert.equal(newer.cloudRetry?.previous, answer);
    assert.equal(observe(newer, finished), newer);
    const successor = observe(closed, {
        ...phase(undefined, 100, crypto.randomUUID()),
        promptAt: 100,
        ancestors: [turn, answer],
    });
    assert.equal(successor.inputVersion, 2);
    assert.equal(successor.cloudRetry, undefined);
    assert.equal(observe(successor, running), successor);
});

test("unmatched retry evidence cannot overtake waits, transfers, stale prompts or missing predecessors", () => {
    assert.equal(observe(emptyRecord, running), emptyRecord);
    const handoff = { ...saved, cloudHandoffTurn: turn };
    assert.equal(observe(handoff, running), handoff);
    assert.equal(observe(saved, { ...finished, promptAt: 9 }), saved);
    assert.equal(observe(saved, { ...phase(answer, 15), retry }), saved);
    assert.throws(() =>
        decideCloudWrite(saved, "id", {
            kind: "observe",
            activity: { ...running, retry: { ...retry, request: turn } },
            since: 1,
        }),
    );
});
