import assert from "node:assert/strict";
import { test } from "node:test";
import type { Phase } from "../../extensions/activity.js";
import type { CloudActivity } from "../../extensions/cloud-activity.js";
import { cloudConversation } from "../../extensions/cloud-directory.js";
import type { CardRecord } from "../../extensions/records.js";
import { createCloudObservation, observeCloudRecord } from "./cloud-observation.js";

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

test("cloud activity keeps old history and manual choices while accepting a new phase", () => {
    const existing: CardRecord = {
        state: "deferred",
        deferred: { sectionVersion: "old", reason: "later" },
        version: 4,
        inputVersion: 0,
        note: "Keep",
        manual: true,
        priority: "high",
    };
    const old = observeCloudRecord(existing, activity("earlier", "review", 10), 50, 100);
    assert.equal(old?.state, "deferred");
    assert.equal(old?.note, "Keep");
    assert.equal(old?.deferred?.reason, "later");
    const running = observeCloudRecord(old, activity("new", "in_progress", 70), 50, 100);
    assert.equal(running?.state, "in_progress");
    assert.equal(running?.priority, "high");
    assert.equal(running?.deferred, undefined);
    const done = observeCloudRecord(running, activity("new", "review", 90), 95, 100);
    assert.equal(done?.state, "review");
    assert.equal(done?.inputVersion, running?.inputVersion);
    assert.equal(observeCloudRecord(done, activity("new", "review", 90), 95, 100), undefined);
});

test("a manual edit protects its column against a completion older than the selection", () => {
    const current = observeCloudRecord(undefined, activity("turn", "in_progress", 55), 50, 60);
    assert(current);
    const manual = { ...current, manual: true, state: "deferred" as const, selectedAt: 70 };
    assert.equal(
        observeCloudRecord(manual, activity("turn", "review", 65), 50, 80)?.state,
        "deferred",
    );
    assert.equal(
        observeCloudRecord(manual, activity("turn", "review", 75), 50, 80)?.state,
        "review",
    );
});

test("a busy cloud poll leaves room for a requested reply and backs off on rate limits", async () => {
    let clock = 1000000;
    let headReads = 0;
    let limited = false;
    const rows = Array.from({ length: 5 }, (_, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000000${index}`,
            is_archived: false,
            update_time: 300,
            ...(index < 4 && { async_status: 3 }),
        }),
    );
    const reply = rows.at(-1);
    assert(reply);
    const reads: string[] = [];
    const observe = createCloudObservation(
        {
            async head() {
                headReads++;
                return rows;
            },
            async read(id) {
                reads.push(id);
                if (limited) throw new Error("429 Too many requests");
                const row = rows.find((row) => row.id === id);
                assert(row);
                return row;
            },
            current() {},
            accept: async () => true,
        },
        900,
        () => clock,
    );
    await observe.run(rows, new Set([reply.id]));
    assert.equal(reads.length, 3);
    assert.equal(reads.at(-1), reply.id);
    limited = true;
    clock += 8000;
    await observe.run(rows, new Set([reply.id]));
    assert.equal(reads.length, 4);
    assert.match(observe.error() ?? "", /限流/);
    clock += 59000;
    await observe.run(rows, new Set([reply.id]));
    assert.equal(reads.length, 4);
    assert.equal(headReads, 1);
});

test("polling rechecks an unfinished record after restart even when the active list shows idle", async () => {
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000009",
        is_archived: false,
        update_time: 30,
    });
    let saved = observeCloudRecord(undefined, activity("turn", "in_progress", 20), 10, 20);
    assert.equal(saved?.state, "in_progress");
    const observer = createCloudObservation(
        {
            head: async () => [row],
            read: async () => ({ ...row, activity: activity("turn", "review", 30) }),
            current() {},
            async accept({ activity }) {
                assert(activity);
                saved = observeCloudRecord(saved, activity, 300, 320);
                return true;
            },
        },
        300,
        () => 320000,
    );
    await observer.run([row], new Set(), new Set([row.id]));
    assert.equal(saved?.state, "review");
});

test("a submitted cloud ID is read without waiting for the history head to list it", async () => {
    let clock = 1000000;
    let heads = 0;
    let published = 0;
    let visible = false;
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000020",
        is_archived: false,
    });
    const observer = createCloudObservation(
        {
            async head() {
                heads++;
                return [];
            },
            async read(id) {
                assert.equal(id, row.id);
                return row;
            },
            current() {},
            async accept(found) {
                assert.equal(found.id, row.id);
                visible = true;
                return true;
            },
            published() {
                assert(visible);
                published++;
            },
        },
        999,
        () => clock,
    );
    await observer.run([], new Set());
    assert.equal(observer.followSubmission(row.id), true);
    assert.equal(observer.followSubmission(row.id), false);
    clock += 1000;
    await observer.run([], new Set());
    assert.equal(heads, 1);
    assert.equal(published, 1);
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
            async head() {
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
