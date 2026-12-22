import assert from "node:assert/strict";
import { test } from "node:test";
import type { Phase } from "../../extensions/activity.js";
import { type CloudActivity, cloudActivity } from "../../extensions/cloud-activity.js";
import { cloudConversation } from "../../extensions/cloud-directory.js";
import {
    applySessionIntent,
    lifecycleState,
    observeCloudRecord,
} from "../../extensions/lifecycle.js";
import type { CardRecord } from "../../extensions/records.js";
import { createCloudObservation } from "./cloud-observation.js";

const projected = (record?: CardRecord) => record && lifecycleState(record);

function activity(turnId: string, state: Phase["state"], at: number): CloudActivity {
    return {
        turnId,
        replyAt: null,
        phase: {
            key: JSON.stringify([turnId, state, []]),
            turnId,
            state,
            at,
            terminal: state !== "in_progress",
            reason: "",
        },
    };
}

test("legacy manual placement without a confirmed boundary requires explicit verification", () => {
    const existing: CardRecord = {
        legacyPlacement: "deferred",
        deferred: { sectionVersion: "old", reason: "later" },
        version: 4,
        inputVersion: 0,
        note: "Keep",
        manual: true,
        priority: "high",
    };
    assert.equal(observeCloudRecord(existing, activity("earlier", "review", 10), 50), undefined);
    const running = activity("new", "in_progress", 70);
    assert.equal(observeCloudRecord(existing, running, 50), undefined);
    assert(running.phase);
    const restored = applySessionIntent(existing, "resume-automatic", running.phase, "test");
    assert.equal(projected(restored), "in_progress");
    assert.equal(restored.priority, "high");
    assert.equal(restored.deferred, undefined);
});

test("a legacy deferral survives uncertain clock ordering while the next phase is recorded", () => {
    const completed = activity("turn", "review", 55);
    const saved = observeCloudRecord(undefined, completed, 0);
    assert(saved && completed.phase);
    const manual = applySessionIntent(
        saved,
        "defer",
        completed.phase,
        "test",
        undefined,
        1_000_000,
    );
    assert.equal(projected(manual), "deferred");
    assert.equal(observeCloudRecord(manual, completed, 0), undefined);
    const next = { ...activity("next", "in_progress", 10), ancestors: ["turn"] };
    assert.equal(observeCloudRecord(manual, { ...next, ancestors: [] }, 0), undefined);
    const running = observeCloudRecord(manual, next, 0);
    assert.equal(running?.cloudChoice, "deferred");
    assert.equal(running?.execution?.state, "in_progress");
    assert.equal(running?.version, manual.version + 1);
    assert.equal(observeCloudRecord(running, completed, 0), undefined);
    assert.equal(observeCloudRecord(running, next, 0), undefined);
});

test("a confirmed turn started and finished during closure replaces the saved running turn", () => {
    const running = observeCloudRecord(undefined, activity("before-close", "in_progress", 90), 80);
    assert(running);
    const saved: CardRecord = { ...running, note: "Keep", priority: "high" };
    for (const state of ["review", "blocked"] as const) {
        const result = { ...activity("during-close", state, 150), promptAt: 110 };
        const updated = observeCloudRecord(saved, result, 180);
        assert.equal(projected(updated), state);
        assert.equal(updated?.inputKey, "during-close");
        assert.equal(updated?.inputVersion, saved.inputVersion + 1);
        assert.equal(updated?.note, "Keep");
        assert.equal(updated?.priority, "high");
        assert.equal(observeCloudRecord(updated, result, 180), undefined);

        const { execution: _execution, ...legacy } = saved;
        const manual = {
            ...legacy,
            legacyPlacement: "deferred" as const,
            manual: true,
            selectedAt: 160,
        };
        assert.equal(projected(observeCloudRecord(manual, result, 180) ?? manual), "deferred");
    }
});

test("an earlier or undated prompt cannot replace a saved running turn with history", () => {
    const running = observeCloudRecord(undefined, activity("running", "in_progress", 90), 80);
    assert(running);
    const missingPrompt = activity("unknown", "review", 160);
    const olderPrompt = { ...activity("older", "review", 190), promptAt: 70 };
    const impossiblePrompt = { ...activity("invalid", "review", 190), promptAt: 195 };
    for (const result of [missingPrompt, olderPrompt, impossiblePrompt])
        assert.equal(observeCloudRecord(running, result, 180), undefined);
    const confirmed = observeCloudRecord(running, { ...missingPrompt, promptAt: 120 }, 180);
    assert.equal(projected(confirmed), "review");
});

test("historical placement cannot override a verified execution phase", () => {
    const current = observeCloudRecord(undefined, activity("running", "in_progress", 25), 20);
    assert(current);
    assert.equal(
        projected({ ...current, legacyPlacement: "deferred", manual: true }),
        "in_progress",
    );
});

test("a repeated App terminal result repairs an older ledger that saved the phase without moving", () => {
    const result = { ...activity("already-finished", "review", 150), promptAt: 110 };
    assert(result.phase);
    const inconsistent: CardRecord = {
        legacyPlacement: "in_progress",
        inputKey: "already-finished",
        phaseKey: result.phase.key,
        cloudPhaseAt: 150,
        inputVersion: 2,
        version: 4,
        note: "Keep",
    };
    const repaired = observeCloudRecord(inconsistent, result, 180);
    assert.equal(projected(repaired), "review");
    assert.equal(repaired?.inputVersion, 2);
    assert.equal(repaired?.version, 5);
    assert.equal(repaired?.note, "Keep");
    assert.equal(observeCloudRecord(repaired, result, 180), undefined);
});

test("dated detail from an older turn leaves a newer cloud record intact", () => {
    const saved = observeCloudRecord(undefined, activity("new", "review", 80), 55);
    assert(saved);
    assert.equal(observeCloudRecord(saved, activity("old", "in_progress", 70), 55), undefined);
    assert.equal(
        observeCloudRecord(saved, { turnId: "old", promptAt: 70, phase: null, replyAt: null }, 55),
        undefined,
    );
});

test("an unattributed interruption leaves the ledger intact until a verifiable result arrives", () => {
    function result(reason: string, at: number) {
        const activity = cloudActivity(
            {
                current_node: "reply",
                mapping: {
                    prompt: { parent: null, message: { id: "prompt", author: { role: "user" } } },
                    reply: {
                        parent: "prompt",
                        message: {
                            id: "reply",
                            author: { role: "assistant" },
                            status: "finished_successfully",
                            end_turn: true,
                            content: { parts: ["answer"] },
                            update_time: at,
                            ...(reason && {
                                metadata: { finish_details: { type: "interrupted", reason } },
                            }),
                        },
                    },
                },
            },
            false,
        );
        assert(activity);
        return activity;
    }
    const running = observeCloudRecord(undefined, activity("prompt", "in_progress", 30), 20);
    const stopped = result("client_stopped", 40);
    assert.equal(observeCloudRecord(undefined, stopped, 20), undefined);
    assert.equal(observeCloudRecord(running, stopped, 20), undefined);
    const failed = observeCloudRecord(running, result("server_error", 45), 20);
    assert.equal(projected(failed), "blocked");
    assert.equal(failed?.execution?.reason, "本轮请求失败，需要处理后重试。");
    assert.equal(failed?.inputVersion, running?.inputVersion);
    assert.equal(observeCloudRecord(failed, result("server_error", 45), 20), undefined);
    const recovered = observeCloudRecord(failed, result("", 65), 20);
    assert.equal(projected(recovered), "review");
});
function latch() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

function nativeFixture() {
    const id = cloudConversation({
        id: crypto.randomUUID(),
        conversation_origin: "tpp",
        is_archived: false,
    }).id;
    const observed: CloudActivity[] = [];
    const holds = latch();
    let pending = false;
    let clock = 1000000;
    let value: CloudActivity | null = null;
    const observer = createCloudObservation(
        {
            current() {},
            loadedActivity: {
                async read() {
                    const next = value;
                    if (pending) await holds.promise;
                    return next;
                },
                async readSubmitted() {
                    return value;
                },
                async accept(_id, activity) {
                    observed.push(activity);
                    return true;
                },
            },
        },
        () => clock,
    );
    return {
        id,
        observer,
        observed,
        holds,
        set(next: CloudActivity | null, held = false) {
            pending = held;
            clock += 9000;
            value = next;
        },
    };
}

test("loaded turns use the acknowledged draft and suppress duplicate completion hints", async () => {
    const { id, observer, observed, set } = nativeFixture();
    set(activity("turn", "in_progress", 1000));
    observer.followSubmission(id, undefined, "draft");
    await observer.runSubmissions();
    assert.equal(observed.length, 1);
    const terminal = { turnId: "turn", terminal: true };
    set({ ...activity("turn", "review", 1002), replyAt: 1002 });
    observer.followSubmission(id, terminal);
    await observer.runSubmissions();
    assert.equal(observer.followSubmission(id, terminal), false);
    assert.equal(observed.length, 2);
});
test("a late running read cannot displace a loaded terminal inspection", async () => {
    const { id, observer, observed, set, holds } = nativeFixture();
    set(activity("turn", "in_progress", 1000), true);
    observer.followSubmission(id, { turnId: "turn", terminal: false });
    set({ ...activity("turn", "review", 1010), replyAt: 1010 });
    await observer.inspectLoadedCompletion(id, "turn", true);
    holds.resolve();
    await observer.runSubmissions();
    assert.deepEqual(
        observed.map((row) => row.phase?.state),
        ["review"],
    );
});

test("an unanswered terminal DOM hint wakes a bound read and a matching directory confirmation retires only that hint", async () => {
    const id = cloudConversation({
        id: crypto.randomUUID(),
        conversation_origin: "tpp",
        is_archived: false,
    }).id;
    const calls: string[] = [];
    let now = 1000000;
    const observer = createCloudObservation(
        {
            current() {},
            loadedActivity: {
                async read(_id, hint) {
                    calls.push(`read-${hint.turnId}`);
                    return null;
                },
                async accept() {
                    assert.fail();
                },
            },
            async recheck(thread, turn) {
                assert.equal(thread, id);
                calls.push(`check-${turn}`);
            },
            published: () => assert.fail("the directory publishes confirmed changes"),
        },
        () => now,
    );
    const hint = { turnId: "turn", terminal: true };
    observer.followSubmission(id, hint);
    await observer.runSubmissions();
    observer.confirmed(id, "old");
    now += 8000;
    await observer.runSubmissions();
    assert.deepEqual(calls, ["read-turn", "check-turn", "read-turn", "check-turn"]);
    observer.confirmed(id, "turn");
    now += 8000;
    assert.equal(observer.followSubmission(id, hint), false);
    await observer.inspectLoadedCompletion(id, "turn", true);
    await observer.runSubmissions();
    assert.equal(calls.length, 4);
    observer.followSubmission(id, { turnId: "next", terminal: true });
    await observer.runSubmissions();
    assert.equal(calls.at(-1), "check-next");
});

test("concurrent completion hints share one pending read and publish one verified terminal", async () => {
    const id = cloudConversation({
        id: crypto.randomUUID(),
        conversation_origin: "tpp",
        is_archived: false,
    }).id;
    const gate = latch();
    let reads = 0,
        writes = 0,
        publications = 0;
    const observer = createCloudObservation({
        current() {},
        loadedActivity: {
            async read() {
                reads++;
                await gate.promise;
                return { ...activity("turn", "review", 1010), replyAt: 1010 };
            },
            async accept() {
                writes++;
                return true;
            },
        },
        published() {
            publications++;
        },
    });
    observer.followSubmission(id, { turnId: "turn", terminal: true });
    const pending = Array.from({ length: 8 }, () =>
        observer.inspectLoadedCompletion(id, "turn", true),
    );
    gate.resolve();
    await Promise.all([...pending, observer.runSubmissions()]);
    assert.deepEqual([reads, writes, publications], [1, 1, 1]);
});

test("native assignment rechecks a failed first hint once and leaves newer and settled turns alone", async () => {
    const { id, observer, observed, set } = nativeFixture();
    const hint = { turnId: "input", terminal: false };
    assert(observer.followSubmission(id, hint));
    await observer.runSubmissions();
    assert(!observer.followNativeAssignment(id, "another"));
    set(activity(hint.turnId, "in_progress", 1000));
    assert(observer.followNativeAssignment(id, hint.turnId));
    assert(!observer.followNativeAssignment(id, hint.turnId));
    await observer.runSubmissions();
    assert.equal(observed.length, 1);
    assert(!observer.followNativeAssignment(id, hint.turnId));
    observer.confirmed(id, hint.turnId);
    assert(!observer.followNativeAssignment(id, hint.turnId));
    assert(!observer.followSubmission(id, hint));
});

test("announcing a native assignment cannot replace a draft read or an incoming terminal", async () => {
    for (const kind of ["submitted", "terminal"]) {
        const { id, observer } = nativeFixture();
        if (kind === "submitted") assert(observer.followSubmission(id, undefined, "draft"));
        else assert(observer.followSubmission(id, { turnId: "input", terminal: true }));
        assert(!observer.followNativeAssignment(id, "input"));
        await observer.runSubmissions();
    }
});
