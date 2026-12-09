import assert from "node:assert/strict";
import { test } from "node:test";
import type { Phase } from "../../extensions/activity.js";
import { type CloudActivity, cloudActivity } from "../../extensions/cloud-activity.js";
import { cloudConversation } from "../../extensions/cloud-directory.js";
import { lifecycleState, observeCloudRecord } from "../../extensions/lifecycle.js";
import type { CardRecord } from "../../extensions/records.js";
import { createCloudCatalogRefresh } from "./cloud-catalog-refresh.js";
import { createCloudObservation } from "./cloud-observation.js";
import { cloudReadPauseError, createCloudReadCooldown } from "./cloud-read-cooldown.js";

function latch() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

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

test("cloud activity keeps old history and manual choices while accepting a new phase", () => {
    const existing: CardRecord = {
        legacyPlacement: "deferred",
        deferred: { sectionVersion: "old", reason: "later" },
        version: 4,
        inputVersion: 0,
        note: "Keep",
        manual: true,
        priority: "high",
    };
    const old = observeCloudRecord(existing, activity("earlier", "review", 10), 50, 100);
    assert.equal(projected(old), "deferred");
    assert.equal(old?.note, "Keep");
    assert.equal(old?.deferred?.reason, "later");
    const running = observeCloudRecord(old, activity("new", "in_progress", 70), 50, 100);
    assert.equal(projected(running), "in_progress");
    assert.equal(running?.priority, "high");
    assert.equal(running?.deferred, undefined);
    const done = observeCloudRecord(running, activity("new", "review", 90), 95, 100);
    assert.equal(projected(done), "review");
    assert.equal(done?.inputVersion, running?.inputVersion);
    assert.equal(observeCloudRecord(done, activity("new", "review", 90), 95, 100), undefined);
});

test("a manual edit protects its column against a completion older than the selection", () => {
    const current = observeCloudRecord(undefined, activity("turn", "in_progress", 55), 50, 60);
    assert(current);
    const { execution: _execution, ...legacy } = current;
    const manual = {
        ...legacy,
        manual: true,
        legacyPlacement: "deferred" as const,
        selectedAt: 70,
    };
    assert.equal(
        projected(observeCloudRecord(manual, activity("turn", "review", 65), 50, 80) ?? manual),
        "deferred",
    );
    assert.equal(
        projected(observeCloudRecord(manual, activity("turn", "review", 75), 50, 80)),
        "review",
    );
});

test("a confirmed turn started and finished during closure replaces the saved running turn", () => {
    const running = observeCloudRecord(undefined, activity("before-close", "in_progress", 90), 80);
    assert(running);
    const saved: CardRecord = { ...running, note: "Keep", priority: "high" };
    for (const state of ["review", "blocked"] as const) {
        const result = { ...activity("during-close", state, 150), promptAt: 110 };
        const updated = observeCloudRecord(saved, result, 180, 200);
        assert.equal(projected(updated), state);
        assert.equal(updated?.inputKey, "during-close");
        assert.equal(updated?.inputVersion, saved.inputVersion + 1);
        assert.equal(updated?.note, "Keep");
        assert.equal(updated?.priority, "high");
        assert.equal(observeCloudRecord(updated, result, 180, 200), undefined);

        const { execution: _execution, ...legacy } = saved;
        const manual = {
            ...legacy,
            legacyPlacement: "deferred" as const,
            manual: true,
            selectedAt: 160,
        };
        assert.equal(projected(observeCloudRecord(manual, result, 180, 200) ?? manual), "deferred");
    }
});

test("an earlier or undated prompt cannot replace a saved running turn with history", () => {
    const running = observeCloudRecord(undefined, activity("running", "in_progress", 90), 80);
    assert(running);
    const missingPrompt = activity("unknown", "review", 160);
    const olderPrompt = { ...activity("older", "review", 190), promptAt: 70 };
    const impossiblePrompt = { ...activity("invalid", "review", 190), promptAt: 195 };
    for (const result of [missingPrompt, olderPrompt, impossiblePrompt])
        assert.equal(observeCloudRecord(running, result, 180, 200), undefined);
    const confirmed = observeCloudRecord(running, { ...missingPrompt, promptAt: 120 }, 180, 200);
    assert.equal(projected(confirmed), "review");
});

test("historical placement cannot override a verified execution phase", () => {
    const current = observeCloudRecord(undefined, activity("running", "in_progress", 25), 20, 30);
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
    const repaired = observeCloudRecord(inconsistent, result, 180, 200);
    assert.equal(projected(repaired), "review");
    assert.equal(repaired?.inputVersion, 2);
    assert.equal(repaired?.version, 5);
    assert.equal(repaired?.note, "Keep");
    assert.equal(observeCloudRecord(repaired, result, 180, 200), undefined);
});

test("dated detail from an older turn leaves a newer cloud record intact", () => {
    const saved = observeCloudRecord(undefined, activity("new", "review", 80), 55, 100);
    assert(saved);
    assert.equal(observeCloudRecord(saved, activity("old", "in_progress", 70), 55, 100), undefined);
    assert.equal(
        observeCloudRecord(
            saved,
            { turnId: "old", promptAt: 70, phase: null, replyAt: null },
            55,
            100,
        ),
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
    const running = observeCloudRecord(undefined, activity("prompt", "in_progress", 30), 20, 70);
    const stopped = result("client_stopped", 40);
    assert.equal(observeCloudRecord(undefined, stopped, 20, 70), undefined);
    assert.equal(observeCloudRecord(running, stopped, 20, 70), undefined);
    const failed = observeCloudRecord(running, result("server_error", 45), 20, 70);
    assert.equal(projected(failed), "blocked");
    assert.equal(failed?.execution?.reason, "本轮请求失败，需要处理后重试。");
    assert.equal(failed?.inputVersion, running?.inputVersion);
    assert.equal(observeCloudRecord(failed, result("server_error", 45), 20, 70), undefined);
    const recovered = observeCloudRecord(failed, result("", 65), 20, 70);
    assert.equal(projected(recovered), "review");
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
            async history(archived) {
                if (!archived) headReads++;
                return { rows: archived ? [] : rows, nextOffset: null };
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
    const headsAtLimit = headReads;
    clock += 59000;
    await observe.run(rows, new Set([reply.id]));
    assert.equal(reads.length, 4);
    assert.equal(headReads, headsAtLimit);
});

test("reply sorting fills missing times and watches confirmed cards for actual changes", async () => {
    let clock = 1_000_000;
    const rows = [10, null, undefined].map((recentReplyAt, index) => ({
        ...cloudConversation({
            id: `00000000-0000-4000-8000-00000000009${index}`,
            is_archived: false,
            update_time: 200,
        }),
        ...(recentReplyAt !== undefined && { recentReplyAt }),
    }));
    const [known, , missing] = rows;
    assert(known && missing);
    const reads: string[] = [];
    const observer = createCloudObservation(
        {
            async history() {
                return { rows, nextOffset: null };
            },
            async read(id) {
                reads.push(id);
                const row = rows.find((entry) => entry.id === id);
                assert(row);
                return {
                    ...row,
                    activity: { ...activity("reply", "review", 210), replyAt: 210 },
                };
            },
            current() {},
            async accept(row) {
                const index = rows.findIndex(({ id }) => id === row.id);
                rows[index] = row;
                return true;
            },
        },
        900,
        () => clock,
    );
    const sorting = new Set(rows.map(({ id }) => id));
    await observer.run(rows, sorting, new Set(), "recent");
    clock += 61_000;
    await observer.run(rows, sorting, new Set(), "recent");
    assert.deepEqual(reads, [missing.id]);

    clock += 8_000;
    const before = [...rows];
    rows[0] = { ...known, updatedAt: 220 };
    await observer.run(before, sorting, new Set(), "recent");
    assert.deepEqual(reads, [missing.id, known.id]);
});

test("an external turn appears on the next fresh head without accelerating older scans", async () => {
    const started = 1000000;
    let clock = started;
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000006",
        is_archived: false,
        async_status: 3,
    });
    const heads: number[] = [];
    const older: number[] = [];
    const details: number[] = [];
    const refresh = createCloudCatalogRefresh(
        () => null,
        () => clock,
    );
    const current = () => {};
    const observer = createCloudObservation(
        {
            history(archived, offset, observe) {
                if (archived) assert.equal(observe, true);
                return refresh.history(
                    "workspace",
                    async () => {
                        (archived ? older : heads).push(clock - started);
                        return {
                            rows: archived || clock < started + 4500 ? [] : [row],
                            nextOffset: null,
                        };
                    },
                    current,
                    async () => {},
                    { archived, offset, ...(observe && { observe }) },
                );
            },
            async read(id) {
                assert.equal(id, row.id);
                details.push(clock - started);
                return { ...row, activity: activity("turn", "in_progress", clock / 1000) };
            },
            current,
            accept: async () => true,
        },
        999,
        () => clock,
    );
    for (const elapsed of [0, 4000, 8000, 12000]) {
        clock = started + elapsed;
        await observer.run(elapsed >= 12000 ? [row] : [], new Set());
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
    assert.deepEqual(heads, [0, 8000]);
    assert.deepEqual(older, [0, 12000]);
    assert.equal(details[0], 8000);
});

test("reusing the same active page does not requeue an older title after exact readback", async () => {
    const started = 1000000;
    let clock = started;
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000005",
        title: "Current",
        is_archived: false,
    });
    let reads = 0;
    const observer = createCloudObservation(
        {
            async history() {
                return {
                    rows: [{ ...row, title: "Stale" }],
                    nextOffset: null,
                    readStartedAt: started,
                };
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
    for (const elapsed of [0, 4000, 8000]) {
        clock = started + elapsed;
        await observer.run([row], new Set(), new Set(), "recent");
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
    assert.equal(reads, 1);
});

test("an open board rechecks a running turn between regular detail cycles", async () => {
    const started = 1000000;
    let clock = started;
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000007",
        is_archived: false,
        async_status: 3,
    });
    const reads: number[] = [];
    const phases: Phase["state"][] = [];
    const observer = createCloudObservation(
        {
            async history() {
                return { rows: [], nextOffset: null };
            },
            async read() {
                reads.push(clock - started);
                const running = clock < started + 7500;
                return {
                    ...row,
                    running,
                    activity: activity("turn", running ? "in_progress" : "review", clock / 1000),
                };
            },
            current() {},
            async accept({ activity }) {
                assert(activity?.phase);
                phases.push(activity.phase.state);
                return true;
            },
        },
        999,
        () => clock,
    );
    for (const elapsed of [0, 3999, 4000, 7500, 8000, 12000]) {
        clock = started + elapsed;
        await observer.run(
            elapsed >= 12000 ? [{ ...row, running: false }] : [row],
            new Set(),
            new Set(),
            "recent",
        );
    }
    assert.deepEqual(reads, [0, 4000, 8000]);
    assert.deepEqual(phases, ["in_progress", "in_progress", "review"]);
});

for (const heldRead of ["regular", "early"] as const) {
    test(`a slow ${heldRead} detail does not hold another running cloud card`, async () => {
        const started = 1000000;
        let clock = started;
        const rows = [null, "tpp"].map((origin, index) =>
            cloudConversation({
                id: `00000000-0000-4000-8000-00000000007${index}`,
                conversation_origin: origin,
                is_archived: false,
                async_status: 3,
            }),
        );
        const [chat, work] = rows;
        assert(chat && work);
        const [slow, other] = heldRead === "regular" ? [work, chat] : [chat, work];
        const firstRows = [slow, other];
        const initialReads = firstRows.map(({ id }) => id);
        const elapsed = heldRead === "regular" ? 8000 : 4000;
        const entered = latch();
        const hold = latch();
        const reads: string[] = [];
        const completed: string[] = [];
        const observer = createCloudObservation(
            {
                history: async () => ({ rows, nextOffset: null }),
                async read(id) {
                    reads.push(id);
                    const row = id === chat.id ? chat : work;
                    const running = clock === started;
                    if (id === slow.id && !running) {
                        entered.resolve();
                        await hold.promise;
                    }
                    return {
                        ...row,
                        running,
                        activity: activity(id, running ? "in_progress" : "review", clock / 1000),
                    };
                },
                current() {},
                async accept(row) {
                    if (row.activity?.phase?.state === "review") completed.push(row.id);
                    return true;
                },
            },
            999,
            () => clock,
        );
        await observer.run(firstRows, new Set(), new Set(), "recent");
        assert.deepEqual(reads, initialReads);
        clock += elapsed;
        const earlier = observer.run(firstRows, new Set(), new Set(), "recent");
        let later: Promise<void> | undefined;
        try {
            await entered.promise;
            assert.deepEqual(reads, [...initialReads, slow.id]);
            clock += 4000;
            later = observer.run(firstRows, new Set(), new Set(), "recent");
            await new Promise<void>((resolve) => setImmediate(resolve));
            assert.deepEqual(completed, [other.id]);
            assert.deepEqual(reads, [...initialReads, slow.id, other.id]);
        } finally {
            hold.resolve();
            await Promise.all([earlier, later]);
        }
        assert.deepEqual(completed, [other.id, slow.id]);
        assert.deepEqual(reads, [...initialReads, slow.id, other.id]);
    });
}

for (const page of ["recent", "archived"] as const) {
    test(`a slow ${page} page does not hold running turns or their next detail check`, async () => {
        let clock = 1000000;
        const row = cloudConversation({
            id: "00000000-0000-4000-8000-000000000008",
            is_archived: false,
            async_status: 3,
        });
        let finishPage!: () => void;
        const slowPage = new Promise<void>((resolve) => {
            finishPage = resolve;
        });
        const historyReads: string[] = [];
        const observed: Phase["state"][] = [];
        const observer = createCloudObservation(
            {
                async history(archived) {
                    const source = archived ? "archived" : "recent";
                    historyReads.push(source);
                    if (source === page) {
                        await slowPage;
                        throw new Error("429 Too many requests");
                    }
                    return { rows: [row], nextOffset: null };
                },
                async read() {
                    const running = clock === 1000000;
                    return {
                        ...row,
                        running,
                        activity: activity(
                            "current",
                            running ? "in_progress" : "review",
                            clock / 1000,
                        ),
                    };
                },
                current() {},
                async accept({ activity }) {
                    assert(activity?.phase);
                    observed.push(activity.phase.state);
                    return true;
                },
            },
            999,
            () => clock,
        );
        const first = observer.run([row], new Set());
        let next: Promise<void> | undefined;
        try {
            await new Promise<void>((resolve) => setImmediate(resolve));
            assert.deepEqual(observed, ["in_progress"]);
            clock += 16000;
            next = observer.run([row], new Set());
            await new Promise<void>((resolve) => setImmediate(resolve));
            assert.deepEqual(observed, ["in_progress", "review"]);
        } finally {
            finishPage();
            await Promise.all([first, next]);
        }
        assert.match(observer.error() ?? "", /限流/);
        clock += 16000;
        await observer.run([row], new Set());
        assert.deepEqual(
            historyReads,
            page === "recent" ? ["recent"] : ["recent", "archived", "recent"],
        );
        assert.deepEqual(observed, ["in_progress", "review"]);
    });
}

test("a recent list change still gets checked when an earlier detail read finishes afterward", async () => {
    let clock = 1000000;
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-00000000000a",
        title: "Original",
        is_archived: false,
    });
    const renamed = { ...row, title: "Changed" };
    let finishRead!: (value: typeof row) => void;
    const firstDetail = new Promise<typeof row>((resolve) => {
        finishRead = resolve;
    });
    let reads = 0;
    const accepted: string[] = [];
    const observer = createCloudObservation(
        {
            history: async () => ({ rows: [renamed], nextOffset: null }),
            read: async () => (++reads === 1 ? firstDetail : renamed),
            current() {},
            async accept(row) {
                accepted.push(row.title);
                return true;
            },
        },
        999,
        () => clock,
    );
    const first = observer.run([row], new Set(), new Set([row.id]), "recent");
    await new Promise<void>((resolve) => setImmediate(resolve));
    finishRead(row);
    await first;
    assert.deepEqual(accepted, ["Original"]);
    clock += 8000;
    await observer.run([row], new Set(), new Set(), "recent");
    assert.deepEqual(accepted, ["Original", "Changed"]);
});

test("a fresh Chat and Work can both publish while an unrelated detail is held", async () => {
    let clock = 1000000;
    let headReads = 0;
    const running = cloudConversation({
        id: "00000000-0000-4000-8000-00000000000b",
        is_archived: false,
        async_status: 3,
    });
    const external = [null, "tpp", null].map((origin, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000006${index}`,
            is_archived: false,
            conversation_origin: origin,
        }),
    );
    const due = external.slice(0, 2).map(({ id }) => id);
    const held = latch();
    const reads: string[] = [];
    const accepted: string[] = [];
    const observer = createCloudObservation(
        {
            async history() {
                return { rows: ++headReads === 1 ? [running] : external, nextOffset: null };
            },
            async read(id) {
                reads.push(id);
                if (id === running.id) {
                    await held.promise;
                    return { ...running, running: false };
                }
                const row = external.find((row) => row.id === id);
                assert(row);
                return { ...row, activity: activity("browser-turn", "review", clock / 1000) };
            },
            current() {},
            async accept(row) {
                if (row.id !== running.id) assert.equal(row.activity?.phase?.state, "review");
                accepted.push(row.id);
                return true;
            },
        },
        999,
        () => clock,
    );
    const first = observer.run([running], new Set(), new Set(), "recent");
    let second: Promise<void> | undefined;
    try {
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(headReads, 1);
        assert.deepEqual(reads, [running.id]);
        clock += 8000;
        second = observer.run([running], new Set(), new Set(), "recent");
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(headReads, 2);
        assert.deepEqual(reads, [running.id, ...due]);
        assert.deepEqual(accepted, due);
    } finally {
        held.resolve();
        await Promise.all([first, second]);
    }
    assert.deepEqual(reads, [running.id, ...due]);
    assert.deepEqual(accepted, [...due, running.id]);
});

test("the initial active page is the baseline during a cold detail read", async () => {
    let clock = 1000000;
    const rows = Array.from({ length: 4 }, (_, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000003${index}`,
            is_archived: false,
            update_time: index === 2 ? 1000 : 60,
        }),
    );
    const [unfinished, unchanged, fresh, previous] = rows;
    assert(unfinished && unchanged && fresh && previous);
    const changed = { ...previous, updatedAt: 1010 };
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
        release = resolve;
    });
    const reads: string[] = [];
    const observer = createCloudObservation(
        {
            history: async () => ({ rows: [unchanged, fresh, changed], nextOffset: null }),
            async read(id) {
                reads.push(id);
                if (id === unfinished.id) await held;
                return id === changed.id ? changed : rows.find((row) => row.id === id);
            },
            current() {},
            accept: async () => true,
        },
        999,
        () => clock,
    );
    const tracked = new Set([unfinished.id, previous.id]);
    const cold = observer.run([], new Set(), tracked, "details");
    let poll: Promise<void> | undefined;
    try {
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.deepEqual(reads, [unfinished.id]);
        const initial = [unchanged, fresh, previous];
        observer.seedHistoryHead({ rows: initial, nextOffset: null });
        clock += 12000;
        poll = observer.run(initial, new Set(), tracked, "recent");
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.deepEqual(reads, [unfinished.id, changed.id]);
    } finally {
        release();
        await Promise.all([cold, poll]);
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(reads, [unfinished.id, changed.id, fresh.id]);
});

test("an unfinished card can retry while newly discovered history consumes the detail budget", async () => {
    let clock = 1000000;
    const rows = Array.from({ length: 7 }, (_, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000002${index}`,
            is_archived: false,
        }),
    );
    const unfinished = rows[0];
    assert(unfinished);
    const reads: string[] = [];
    const observer = createCloudObservation(
        {
            history: async () => ({ rows, nextOffset: null }),
            async read(id) {
                reads.push(id);
                if (reads.length === 1) return undefined;
                return rows.find((row) => row.id === id);
            },
            current() {},
            accept: async () => true,
        },
        999,
        () => clock,
    );
    const tracked = new Set([unfinished.id]);
    await observer.run([unfinished], new Set(), tracked, "recent");
    assert.deepEqual(
        reads.slice(0, 3),
        rows.slice(0, 3).map(({ id }) => id),
    );

    clock += 8000;
    await observer.run([unfinished], new Set(), tracked, "recent");
    assert.equal(reads.length, 6);
    assert.deepEqual(reads.slice(3), [unfinished.id, rows[3]?.id, rows[4]?.id]);
});

test("polling rechecks an unfinished record after restart even when the active list shows idle", async () => {
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000009",
        is_archived: false,
        update_time: 30,
    });
    let saved = observeCloudRecord(undefined, activity("turn", "in_progress", 20), 10, 20);
    assert.equal(projected(saved), "in_progress");
    const observer = createCloudObservation(
        {
            history: async (archived) => ({ rows: archived ? [] : [row], nextOffset: null }),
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
    assert.equal(projected(saved), "review");
});

test("a submitted cloud ID is read without waiting for the history head to list it", async () => {
    let clock = 1000000;
    let heads = 0;
    let published = 0;
    let visible = false;
    let reads = 0;
    const installed: CardRecord[] = [];
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000020",
        is_archived: false,
    });
    const observer = createCloudObservation(
        {
            async history(archived) {
                if (!archived) heads++;
                return { rows: [], nextOffset: null };
            },
            async read(id) {
                assert.equal(id, row.id);
                reads++;
                if (reads < 3) return row;
                return { ...row, activity: activity("first-turn", "review", clock / 1000) };
            },
            current() {},
            async accept(found) {
                assert.equal(found.id, row.id);
                visible = true;
                if (found.activity) {
                    const next = observeCloudRecord(
                        installed.at(-1),
                        found.activity,
                        999,
                        clock / 1000,
                    );
                    if (next) installed.push(next);
                }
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
    assert.equal(reads, 1);

    clock += 3000;
    await observer.run([], new Set(), new Set(), "details");
    assert.equal(reads, 2);
    assert.equal(published, 1);
    assert.equal(installed.length, 0);

    clock += 8000;
    await observer.run([], new Set(), new Set(), "details");
    assert.equal(heads, 1);
    assert.equal(reads, 3);
    assert.equal(published, 2);
    assert.equal(projected(installed[0]), "review");
    assert.equal(installed[0]?.inputVersion, 1);
});

test("only the visible cloud conversation keeps its queued read through an App limit", async () => {
    let clock = 1000000;
    const cooldown = createCloudReadCooldown(() => clock);
    cooldown.pause();
    const rows = [null, "tpp"].map((conversation_origin, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000008${index}`,
            conversation_origin,
            is_archived: false,
        }),
    );
    const [previous, current] = rows;
    assert(previous && current);
    const reads: string[] = [];
    const published: string[] = [];
    const observer = createCloudObservation(
        {
            history: async () => ({ rows: [], nextOffset: null }),
            async read(id) {
                reads.push(id);
                return rows.find((row) => row.id === id);
            },
            current() {},
            async accept(row) {
                published.push(row.id);
                return true;
            },
        },
        999,
        () => clock,
        cooldown,
    );
    observer.followVisibleConversation(previous.id);
    observer.followVisibleConversation(current.id);
    assert.deepEqual(reads, []);
    clock = cooldown.until() + 1;
    await observer.runSubmissions();
    assert.deepEqual(published, [current.id]);
    clock += 8000;
    await observer.runSubmissions();
    assert.deepEqual(reads, [current.id], "viewing a conversation does not wait for a new turn");
});

test("a newly submitted ID bypasses an activity poll already waiting for history", async () => {
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000022",
        is_archived: false,
    });
    let finishHistory!: () => void;
    const history = new Promise<void>((resolve) => {
        finishHistory = resolve;
    });
    let beginHistory!: () => void;
    const reading = new Promise<void>((resolve) => {
        beginHistory = resolve;
    });
    const reads: string[] = [];
    let published = false;
    const observer = createCloudObservation(
        {
            async history() {
                beginHistory();
                await history;
                return { rows: [row], nextOffset: null };
            },
            async read(id) {
                reads.push(id);
                return row;
            },
            current() {},
            accept: async () => true,
            published() {
                published = true;
            },
        },
        999,
        () => 1000000,
    );
    const regular = observer.run([], new Set());
    try {
        await reading;
        assert(observer.followSubmission(row.id));
        await observer.runSubmissions();
        assert(published, "the activity poll blocked the exact submission read");
        assert.deepEqual(reads, [row.id]);
    } finally {
        finishHistory();
        await regular;
    }
    assert.deepEqual(reads, [row.id]);
});

for (const slowOrigin of [null, "tpp"] as const) {
    const source = slowOrigin === null ? "Chat" : "Work";
    test(`a slow ${source} submission does not hold discovery of another cloud turn`, async () => {
        const [slow, other] = [slowOrigin, slowOrigin === null ? "tpp" : null].map(
            (conversation_origin, index) =>
                cloudConversation({
                    id: `00000000-0000-4000-8000-00000000003${index}`,
                    conversation_origin,
                    is_archived: false,
                }),
        );
        assert(slow && other);
        let finish!: () => void;
        const wait = new Promise<void>((resolve) => {
            finish = resolve;
        });
        const reads: string[] = [];
        const accepted: string[] = [];
        let historyReads = 0;
        const observer = createCloudObservation(
            {
                async history() {
                    historyReads++;
                    return { rows: [other], nextOffset: null };
                },
                async read(id) {
                    reads.push(id);
                    if (id === slow.id) {
                        await wait;
                        return { ...slow, activity: activity("submitted", "review", 1001) };
                    }
                    assert.equal(id, other.id);
                    return { ...other, activity: activity("external", "in_progress", 1000) };
                },
                current() {},
                async accept(row) {
                    accepted.push(row.id);
                    return true;
                },
            },
            999,
            () => 1000000,
        );
        assert(observer.followSubmission(slow.id, { turnId: "submitted", terminal: false }));
        const pass = observer.run([], new Set(), new Set(), "recent");
        try {
            await new Promise<void>((resolve) => setImmediate(resolve));
            assert.equal(historyReads, 1);
            assert.deepEqual(reads, [slow.id, other.id]);
            assert.deepEqual(accepted, [other.id]);
        } finally {
            finish();
            await pass;
        }
        assert.deepEqual(accepted, [other.id, slow.id]);
    });
}

test("simultaneous submissions share two detail slots and never repeat one pending ID", async () => {
    const [work, chat, queued, background] = ["tpp", null, "tpp", null].map(
        (conversation_origin, index) =>
            cloudConversation({
                id: `00000000-0000-4000-8000-00000000004${index}`,
                conversation_origin,
                is_archived: false,
            }),
    );
    assert(work && chat && queued && background);
    let finishWork!: () => void;
    let finishChat!: () => void;
    const workRead = new Promise<void>((resolve) => {
        finishWork = resolve;
    });
    const chatRead = new Promise<void>((resolve) => {
        finishChat = resolve;
    });
    const reads: string[] = [];
    const accepted: string[] = [];
    const observer = createCloudObservation(
        {
            async history() {
                return { rows: [], nextOffset: null };
            },
            async read(id) {
                reads.push(id);
                if (id === work.id) await workRead;
                if (id === chat.id) await chatRead;
                const found = [work, chat, queued, background].find((row) => row.id === id);
                assert(found);
                return { ...found, activity: activity("current", "review", 1001) };
            },
            current() {},
            async accept(row) {
                accepted.push(row.id);
                return true;
            },
        },
        999,
        () => 1000000,
    );
    let backgroundPass: Promise<void> | undefined;
    try {
        assert(observer.followSubmission(work.id, { turnId: "current", terminal: false }));
        assert(observer.followSubmission(chat.id));
        assert(observer.followSubmission(queued.id));
        assert(observer.followSubmission(work.id, { turnId: "current", terminal: true }));
        backgroundPass = observer.run(
            [{ ...background, running: true }],
            new Set(),
            new Set(),
            "details",
        );
        assert.deepEqual(reads, [work.id, chat.id]);

        finishChat();
        await new Promise<void>((resolve) => setImmediate(resolve));
        const pending = observer.runSubmissions();
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.deepEqual(reads, [work.id, chat.id, queued.id]);
        assert.deepEqual(accepted, [chat.id, queued.id]);
        finishWork();
        await pending;
    } finally {
        finishChat();
        finishWork();
        await backgroundPass;
        await observer.runSubmissions();
    }
    assert.deepEqual(accepted, [chat.id, queued.id, work.id]);
});

test("a native submission waits for the same card's background detail before checking again", async () => {
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000043",
        is_archived: false,
    });
    const reads: string[] = [];
    const accepted: string[] = [];
    let finish!: () => void;
    const slow = new Promise<void>((resolve) => {
        finish = resolve;
    });
    const observer = createCloudObservation(
        {
            async history() {
                return { rows: [row], nextOffset: null };
            },
            async read(id) {
                assert.equal(id, row.id);
                const turn = reads.length ? "submitted" : "old";
                reads.push(turn);
                if (turn === "old") await slow;
                return { ...row, activity: activity(turn, "review", 1000) };
            },
            current() {},
            async accept(found) {
                assert(found.activity?.turnId);
                accepted.push(found.activity.turnId);
                return true;
            },
        },
        999,
        () => 1000000,
    );
    const initial = observer.run([], new Set(), new Set(), "recent");
    try {
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.deepEqual(reads, ["old"]);
        assert(observer.followSubmission(row.id, { turnId: "submitted", terminal: true }));
        assert.deepEqual(reads, ["old"]);
    } finally {
        finish();
        await initial;
    }
    await observer.runSubmissions();
    assert.deepEqual(reads, ["old", "submitted"]);
    assert.deepEqual(accepted, ["submitted"]);
});

test("a terminal App inspection can publish while the same card's detail is held", async () => {
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000048",
        is_archived: false,
    });
    const started = latch();
    const detail = latch();
    const accepted: CloudActivity[] = [];
    const blocked = activity("current-turn", "blocked", 1001);
    const observer = createCloudObservation(
        {
            history: async () => ({ rows: [row], nextOffset: null }),
            async read() {
                started.resolve();
                await detail.promise;
                return { ...row, activity: activity("current-turn", "in_progress", 1000) };
            },
            current() {},
            async accept(found) {
                assert(found.activity);
                accepted.push(found.activity);
                return true;
            },
            loadedActivity: {
                async read(_id, hint, waitForTerminal) {
                    assert.equal(waitForTerminal, true);
                    assert.deepEqual(hint, { turnId: "current-turn", terminal: true });
                    return blocked;
                },
                async accept(_id, result) {
                    accepted.push(result);
                    return true;
                },
            },
        },
        999,
        () => 1002000,
    );
    const initial = observer.run([], new Set(), new Set(), "recent");
    try {
        await started.promise;
        await observer.inspectLoadedCompletion(row.id, "current-turn", true);
        assert.deepEqual(accepted, [blocked]);
    } finally {
        detail.resolve();
        await initial;
    }
    assert.deepEqual(accepted, [blocked]);
});

test("an explicit terminal hint keeps its App result when both detail slots are occupied", async () => {
    const rows = [1, 2].map((index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000005${index}`,
            is_archived: false,
        }),
    );
    const [chat, work] = rows;
    assert(chat && work);
    const detail = latch();
    const unconfirmedInspection = latch();
    const localApply = latch();
    const localStarted = latch();
    const blocked = activity("current-turn", "blocked", 1001);
    const applications: string[] = [];
    const reads: string[] = [];
    const inspections: (true | undefined)[] = [];
    const observer = createCloudObservation(
        {
            history: async () => ({ rows: [], nextOffset: null }),
            async read(id) {
                reads.push(id);
                await detail.promise;
                const row = rows.find((item) => item.id === id);
                assert(row);
                return { ...row, activity: activity("current-turn", "in_progress", 1000) };
            },
            current() {},
            async accept(row) {
                applications.push(row.id);
                return true;
            },
            loadedActivity: {
                async read(id, _hint, waitForTerminal) {
                    assert.equal(id, chat.id);
                    inspections.push(waitForTerminal);
                    if (!waitForTerminal) {
                        await unconfirmedInspection.promise;
                        return null;
                    }
                    return blocked;
                },
                async accept(id) {
                    localStarted.resolve();
                    await localApply.promise;
                    applications.push(id);
                    return true;
                },
            },
        },
        999,
        () => 1002000,
    );
    try {
        assert(observer.followSubmission(chat.id));
        assert(observer.followSubmission(work.id));
        const firstInspection = observer.inspectLoadedCompletion(chat.id, "current-turn");
        assert(observer.followSubmission(chat.id, { turnId: "current-turn", terminal: true }));
        unconfirmedInspection.resolve();
        await firstInspection;
        await localStarted.promise;
        assert.deepEqual(reads, [chat.id, work.id]);
        assert.deepEqual(inspections, [undefined, true]);
        detail.resolve();
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.deepEqual(applications, [work.id], "other cards keep accepting their detail");
    } finally {
        unconfirmedInspection.resolve();
        detail.resolve();
        localApply.resolve();
        await observer.runSubmissions();
    }
    assert.deepEqual(applications, [work.id, chat.id], "stale exact activity was discarded");
    assert.deepEqual(reads, [chat.id, work.id]);
});

test("a continued cloud chat follows the exact native turn through stale reads", async () => {
    let clock = 1000000;
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000023",
        is_archived: false,
    });
    const original = activity("old-turn", "review", 997);
    const next = activity("new-turn", "review", 1009);
    const observed: CloudActivity[] = [];
    let result = original;
    let reads = 0;
    const observer = createCloudObservation(
        {
            async history() {
                throw new Error("the history page should not be needed");
            },
            async read() {
                reads++;
                return { ...row, activity: result };
            },
            current() {},
            async accept(found) {
                assert(found.activity);
                observed.push(found.activity);
                return true;
            },
        },
        999,
        () => clock,
    );
    observer.followSubmission(row.id);
    await observer.runSubmissions();
    assert.deepEqual(observed, [original]);

    clock += 1000;
    const hint = { turnId: "new-turn", terminal: false };
    assert(observer.followSubmission(row.id, hint));
    assert.equal(observer.followSubmission(row.id, hint), false);
    await observer.runSubmissions();
    assert.equal(reads, 2);
    assert.deepEqual(observed, [original]);

    result = { ...next, phase: null };
    clock += 3499;
    await observer.runSubmissions();
    assert.equal(reads, 2);
    clock += 1;
    await observer.runSubmissions();
    assert.equal(reads, 3);
    assert.deepEqual(observed, [original]);

    result = next;
    clock += 7999;
    await observer.runSubmissions();
    assert.equal(reads, 3);
    clock += 1;
    await observer.runSubmissions();
    assert.deepEqual(observed, [original, next]);
    clock += 8000;
    await observer.runSubmissions();
    assert.equal(reads, 4);
});

test("an earlier read of a native turn still respects the shared rate-limit cooldown", async () => {
    let clock = 1000000;
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000025",
        is_archived: false,
    });
    const earlier = activity("previous-turn", "review", 999);
    const next = activity("native-turn", "review", 1009);
    const results = [earlier, new Error("429 Too many requests"), next];
    const accepted: CloudActivity[] = [];
    const reads: number[] = [];
    const observer = createCloudObservation(
        {
            async history() {
                throw new Error("history is unnecessary for an exact native turn");
            },
            async read() {
                const result = results[reads.length];
                reads.push(clock);
                if (result instanceof Error) throw result;
                assert(result);
                return { ...row, activity: result };
            },
            current() {},
            async accept(found) {
                assert(found.activity);
                accepted.push(found.activity);
                return true;
            },
        },
        999,
        () => clock,
    );
    observer.followSubmission(row.id, { turnId: "native-turn", terminal: false });
    await observer.run([], new Set(), new Set(), "details");
    clock += 4000;
    await observer.run([], new Set(), new Set(), "details");
    assert.deepEqual(reads, [1000000, 1004000]);
    assert.match(observer.error() ?? "", /限流/);
    assert.deepEqual(accepted, []);
    clock += 59999;
    await observer.run([], new Set(), new Set(), "details");
    assert.equal(reads.length, 2);
    clock += 1;
    await observer.run([], new Set(), new Set(), "details");
    assert.deepEqual(reads, [1000000, 1004000, 1064000]);
    assert.deepEqual(accepted, [next]);
});

test("a cloud completion hint prompts a direct check and waits for a terminal receipt", async () => {
    let clock = 1000000;
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000024",
        is_archived: false,
    });
    const running = activity("current-turn", "in_progress", 1000);
    const finished = activity("current-turn", "review", 1001);
    let result = running;
    let reads = 0;
    const observed: CloudActivity[] = [];
    const observer = createCloudObservation(
        {
            async history() {
                throw new Error("the history page should not be needed");
            },
            async read() {
                reads++;
                return { ...row, activity: result };
            },
            current() {},
            async accept(found) {
                assert(found.activity);
                observed.push(found.activity);
                return true;
            },
            loadedActivity: {
                async read() {
                    return { ...activity("previous-turn", "review", 999), replyAt: 999 };
                },
                async accept() {
                    assert.fail("the loaded completion belonged to another turn");
                },
            },
        },
        999,
        () => clock,
    );
    observer.followSubmission(row.id, { turnId: "current-turn", terminal: false });
    await observer.runSubmissions();
    assert.deepEqual(observed, [running]);

    clock += 1000;
    const completion = { turnId: "current-turn", terminal: true };
    assert(observer.followSubmission(row.id, completion));
    await observer.runSubmissions();
    assert.equal(reads, 2);
    assert.deepEqual(observed, [running]);
    assert.equal(observer.followSubmission(row.id, completion), false);

    result = finished;
    clock += 8000;
    await observer.runSubmissions();
    assert.deepEqual(observed, [running, finished]);
});

test("a loaded running turn still checks for an exact receipt of the same turn", async () => {
    let clock = 1000000;
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000025",
        is_archived: false,
    });
    const running = activity("current-turn", "in_progress", 1000);
    let exact = activity("previous-turn", "review", 999);
    const observed: CloudActivity[] = [];
    const observer = createCloudObservation(
        {
            async history() {
                assert.fail("history was requested");
            },
            read: async () => ({ ...row, activity: exact }),
            current() {},
            async accept(found) {
                assert(found.activity);
                observed.push(found.activity);
                return true;
            },
            loadedActivity: { read: async () => running, accept: async () => true },
        },
        999,
        () => clock,
    );
    observer.followSubmission(row.id, { turnId: "current-turn", terminal: false });
    await observer.runSubmissions();
    clock += 8000;
    await observer.runSubmissions();
    assert.deepEqual(observed, []);
    exact = running;
    clock += 3500;
    await observer.runSubmissions();
    assert.deepEqual(observed, [running]);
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
