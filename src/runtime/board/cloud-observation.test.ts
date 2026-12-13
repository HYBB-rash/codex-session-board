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
import { cloudReadPauseError } from "./cloud-read-cooldown.js";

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

test("a cloud deferral follows the confirmed phase across clock skew and reordered reads", () => {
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
    assert.equal(projected(running), "in_progress");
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

test("loaded completion wins an acknowledgement race and holds through stale detail", async () => {
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000026",
        is_archived: false,
    });
    const running = activity("current-turn", "in_progress", 1000);
    const finished = { ...activity("current-turn", "review", 1001), replyAt: 1001 };
    let acknowledge!: (result: CloudActivity) => void;
    const pending = new Promise<CloudActivity>((resolve) => {
        acknowledge = resolve;
    });
    const checks: boolean[] = [];
    const accepted: CloudActivity[] = [];
    let clock = 1002000;
    let exact = running;
    let exactReads = 0;
    const observer = createCloudObservation(
        {
            async history() {
                assert.fail("history was requested");
            },
            read: async () => {
                exactReads++;
                return { ...row, activity: exact };
            },
            current() {},
            async accept(found) {
                assert(found.activity);
                accepted.push(found.activity);
                return true;
            },
            loadedActivity: {
                async read(_id, hint) {
                    checks.push(hint.terminal);
                    return hint.terminal ? finished : pending;
                },
                async accept(_id, result) {
                    accepted.push(result);
                    return true;
                },
            },
        },
        999,
        () => clock,
    );
    const start = { turnId: "current-turn", terminal: false };
    assert(observer.followSubmission(row.id, start));
    assert(observer.followSubmission(row.id, { ...start, terminal: true }));
    assert.equal(observer.followSubmission(row.id, start), false);
    acknowledge(running);
    await observer.runSubmissions();
    assert.deepEqual(checks, [false, true]);
    assert.deepEqual(accepted, [finished]);
    assert.equal(exactReads, 0);
    clock += 8000;
    await observer.runSubmissions();
    assert.deepEqual(accepted, [finished]);
    assert.equal(exactReads, 1);
    exact = activity("current-turn", "blocked", 1000);
    clock += 8000;
    await observer.runSubmissions();
    assert.deepEqual(accepted, [finished]);
    assert.equal(exactReads, 2);
    exact = finished;
    clock += 8000;
    await observer.runSubmissions();
    assert.deepEqual(accepted, [finished, finished]);
});

test("inspecting a finished transcript without fresh App evidence never queues exact detail", async () => {
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000028",
        is_archived: false,
    });
    let clock = 1000000;
    let exactReads = 0;
    let cachedReads = 0;
    const observer = createCloudObservation(
        {
            async history() {
                assert.fail("history was requested");
            },
            read: async () => {
                exactReads++;
                return row;
            },
            current() {},
            accept: async () => true,
            loadedActivity: {
                async read(_id, { turnId }) {
                    cachedReads++;
                    return { ...activity(turnId, "review", 999), replyAt: 999 };
                },
                async accept(_id, _result, requireNewTurn) {
                    assert.equal(requireNewTurn, true);
                    return false;
                },
            },
        },
        1000,
        () => clock,
    );
    await observer.inspectLoadedCompletion(row.id, "history");
    clock += 8000;
    await observer.runSubmissions();
    assert.equal(cachedReads, 1);
    assert.equal(exactReads, 0);
});

test("a new submission cannot shorten the App rate-limit backoff", async () => {
    let clock = 1000000;
    let reads = 0;
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000021",
        is_archived: false,
    });
    const observer = createCloudObservation(
        {
            async history() {
                throw new Error("429 Too many requests");
            },
            async read() {
                reads++;
                return row;
            },
            current() {},
            accept: async () => true,
        },
        999,
        () => clock,
    );
    await observer.run([], new Set());
    observer.followSubmission(row.id);
    clock += 59000;
    await observer.run([], new Set());
    assert.equal(reads, 0);
    clock += 1000;
    await observer.run([], new Set());
    assert.equal(reads, 1);
});

test("an observer resumes at the App workspace deadline rather than restarting the pause", async () => {
    let clock = 1020000;
    let reads = 0;
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000026",
        is_archived: false,
    });
    const observer = createCloudObservation(
        {
            async history() {
                throw new Error("history is unnecessary for an exact native turn");
            },
            async read() {
                reads++;
                if (reads === 1) throw cloudReadPauseError(1060000);
                return row;
            },
            current() {},
            accept: async () => true,
        },
        999,
        () => clock,
    );
    observer.followSubmission(row.id);
    await observer.runSubmissions();
    assert.match(observer.error() ?? "", /限流/);
    clock += 39999;
    await observer.runSubmissions();
    assert.equal(reads, 1);
    clock += 1;
    await observer.runSubmissions();
    assert.equal(reads, 2);
    assert.equal(observer.error(), undefined);
});

test("older archive and restore changes require exact readback before publishing", async () => {
    let clock = 1000000;
    let publications = 0;
    const chat = cloudConversation({
        id: "00000000-0000-4000-8000-000000000030",
        is_archived: false,
        update_time: 1,
    });
    const work = cloudConversation({
        id: "00000000-0000-4000-8000-000000000031",
        conversation_origin: "tpp",
        is_archived: true,
        update_time: 1,
    });
    const saved = new Map([
        [chat.id, chat],
        [work.id, work],
    ]);
    const olderChat = { ...chat, archived: true };
    const olderWork = { ...work, archived: false };
    const reads: string[] = [];
    const observation = createCloudObservation(
        {
            async history(archive, offset) {
                if (offset === 0) return { rows: [], nextOffset: archive ? 100 : 40 };
                return { rows: [archive ? olderChat : olderWork], nextOffset: null };
            },
            async read(id) {
                reads.push(id);
                if (id === chat.id && reads.length === 2) return chat;
                return id === chat.id ? olderChat : olderWork;
            },
            current() {},
            async accept(row) {
                saved.set(row.id, row);
                return true;
            },
            published() {
                publications++;
            },
        },
        999,
        () => clock,
    );
    const tick = async () => {
        await observation.run([...saved.values()], new Set());
        clock += 12000;
    };
    await tick();
    assert.deepEqual(reads, []);
    await tick();
    assert.deepEqual(reads, []);
    await tick();
    assert.equal(saved.get(work.id)?.archived, false);
    assert.equal(saved.get(chat.id)?.archived, false);
    await tick();
    assert.deepEqual(reads, [work.id, chat.id]);
    assert.equal(saved.get(chat.id)?.archived, false);
    assert.equal(publications, 1);
    await tick();
    await tick();
    await tick();
    await tick();
    assert.equal(saved.get(chat.id)?.archived, true);
    assert.equal(publications, 2);
});
