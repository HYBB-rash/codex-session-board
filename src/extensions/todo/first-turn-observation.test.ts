import assert from "node:assert/strict";
import { test } from "node:test";
import { localHostId } from "../desktop/connection.js";
import { createFirstTurnObservations } from "./first-turn-observation.js";

const local = { hostId: localHostId, epoch: "initial" };
const threadId = crypto.randomUUID();
const turnId = crypto.randomUUID();
const threadSettings = { model: "sol", serviceTier: "default" };
const settings = { threadId, threadSettings };
const started = { threadId, turn: { id: turnId } };

test("pre-start settings are attributed only to the independently confirmed first turn", () => {
    const observations = createFirstTurnObservations();
    const attempt = observations.begin(local, threadId);
    observations.notice(local, "thread/settings/updated", settings);
    observations.notice(local, "thread/settings/updated", settings);
    observations.notice(local, "turn/started", started);
    observations.notice(local, "turn/started", started);
    observations.notice(local, "turn/completed", started);
    assert.deepEqual(attempt.finish(turnId), threadSettings);
    assert.equal(attempt.finish(turnId), undefined);
});

test("an absent, unconfirmed, late, conflicting, or other-turn event supplies no applied settings", () => {
    const observations = createFirstTurnObservations();
    const setting = ["thread/settings/updated", settings] as const;
    const begin = ["turn/started", started] as const;
    const other = ["turn/started", { threadId, turn: { id: crypto.randomUUID() } }] as const;
    const changed = (serviceTier: string | null) =>
        [
            "thread/settings/updated",
            { threadId, threadSettings: { ...threadSettings, serviceTier } },
        ] as const;
    for (const [label, confirmed, events] of [
        ["absent", turnId, [begin]],
        ["unconfirmed", null, [setting, begin]],
        ["late", turnId, [begin, setting]],
        ["conflict", turnId, [setting, changed("priority"), begin]],
        ["other", turnId, [setting, begin, other]],
        ["wrong-id", crypto.randomUUID(), [setting, begin]],
        ["empty-speed", turnId, [changed(null), begin]],
    ] as const) {
        const attempt = observations.begin(local, threadId);
        for (const [method, params] of events) observations.notice(local, method, params);
        assert.equal(attempt.finish(confirmed), undefined, label);
    }
});

test("replacement connections, accounts and competing first sends discard observations", () => {
    const observations = createFirstTurnObservations();
    const old = observations.begin(local, threadId);
    observations.notice({ ...local, epoch: "reconnected" }, "thread/settings/updated", settings);
    observations.notice(local, "turn/started", started);
    assert.equal(old.finish(turnId), undefined);
    const account = observations.begin(local, threadId);
    observations.notice(local, "thread/settings/updated", settings);
    observations.notice(local, "turn/started", started);
    observations.clear();
    const first = observations.begin(local, threadId);
    const second = observations.begin(local, threadId);
    observations.notice(local, "thread/settings/updated", settings);
    observations.notice(local, "turn/started", started);
    assert.equal(account.finish(turnId), undefined);
    assert.equal(first.finish(turnId), undefined);
    assert.equal(second.finish(turnId), undefined);
});
