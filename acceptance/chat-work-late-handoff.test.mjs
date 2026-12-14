import assert from "node:assert/strict";
import { test } from "node:test";
import {
    complete,
    facts,
    frame,
    installation,
    live,
    next,
    reply,
    requests,
    response,
    session,
    turn,
} from "./cloud-obligations.mjs";

function output(handoff = false, id = next) {
    return {
        ...reply({}, id, null),
        status: "in_progress",
        end_turn: false,
        metadata: handoff ? { trigger_async_ux: true } : {},
    };
}

const done = frame([reply({}, next, 26)]);
const held = ["in_progress", null, "in_progress", false, true];

for (const source of ["chat", "work"]) {
    for (const kind of ["plain", ...Object.keys(requests)]) {
        for (const outcome of ["normal", "between reads", "after success"]) {
            test(`${source} reactive late reader ${kind} ${outcome}`, async (t) => {
                let captures = 0;
                const { window, calls } = installation(t, source, undefined, {
                    reactive: true,
                    read({ action }, result) {
                        if (action === "observed-blocker" && result?.activity.handoff) captures++;
                    },
                });
                const first = window();
                await first.read(live());
                const path = [];
                if (kind !== "plain") {
                    const waiting = await first.read(live(requests[kind]));
                    assert.equal(waiting.card.state, "blocked");
                    path.push(requests[kind], response(kind));
                }
                const observer = first.peer();
                const partial = live(...path, output());
                const active = await observer.read(partial);
                assert.equal(active.card.state, "in_progress");
                assert.doesNotMatch(active.card.cloudStatus ?? "", /等待你/);
                const final = frame([...path, reply({}, next, 26)]);
                if (outcome === "after success")
                    assert.deepEqual(facts(await window().read(final, true)), complete);
                const handoff = outcome !== "normal";
                if (handoff) {
                    const flagged = live(...path, output(true));
                    observer.present(flagged);
                    observer.present(partial);
                    observer.present(flagged);
                    observer.present(partial);
                    await observer.committed();
                    assert.equal(captures, 1);
                }
                const saved = await observer.saved();
                const reopened = window();
                const result = await reopened.read(final, true);
                assert.deepEqual(facts(result), handoff ? held : complete);
                assert.equal(result.record.cloudHandoffTurn, handoff ? turn : undefined);
                if (handoff) assert.deepEqual(result.record, saved);
                assert.deepEqual((await reopened.read(final, true)).record, result.record);
                assert.deepEqual(calls, []);
            });
        }
    }

    for (const who of ["original", "inherited input", "partial"]) {
        for (const manual of [false, true]) {
            test(`${source} ${who} late handoff preserves manual=${manual}`, async (t) => {
                const { window } = installation(t, source, undefined, {
                    reactive: who !== "original",
                });
                const reader = window();
                if (who !== "partial") await reader.read(live());
                const active = await reader.read(live(output()));
                if (manual) await reader.defer(active);
                const success = await reader.peer().read(done, true);
                assert.equal(success.record.execution.terminal, true);
                reader.present(live(output(true)));
                await reader.committed();
                const result = await window().read(done, true);
                assert.equal(result.record.cloudHandoffTurn, turn);
                assert.equal(result.card.state, manual ? "deferred" : "in_progress");
                assert.equal(result.card.manual, manual);
                assert.equal(result.card.canArchive, true);
                if (manual) assert.equal(result.record.note, "retain");
                else assert.equal(result.record.execution.terminal, false);
            });
        }
    }

    for (const who of ["early", "late"]) {
        for (const kind of [
            "attempt",
            "request",
            "fork",
            "retry",
            "optimistic",
            "prior",
            "prompt",
        ]) {
            test(`${source} ${who} subscription and snapshot reject ${kind}`, async (t) => {
                const { window } = installation(t, source);
                const reader = window();
                if (who === "early") await reader.read(live());
                await reader.read(live(output()));
                const stale = live(output(true));
                if (kind === "attempt") stale.R1 = crypto.randomUUID();
                if (kind === "request") stale.LT = crypto.randomUUID();
                if (kind === "retry") stale.fY.retryPending = true;
                if (kind === "optimistic") stale.iU = turn;
                if (kind === "prompt") stale.fY.promptMessageId = crypto.randomUUID();
                if (kind === "prior" || kind === "fork") {
                    const old = crypto.randomUUID();
                    stale.Jv[old] = {
                        id: old,
                        parent: turn,
                        children: [],
                        message: output(true, old),
                    };
                    stale.Jv[turn].children = kind === "fork" ? [old, next] : [old];
                    stale.Od = old;
                }
                reader.present(stale);
                assert(!reader.observer.handedOff(session, turn));
                const result = await reader.read(stale);
                assert.equal(result.record.cloudHandoffTurn, undefined);
                assert.deepEqual(facts(await window().read(done, true)), complete);
            });
        }
    }

    test(`${source} late binding never certifies undated success`, async (t) => {
        t.mock.timers.enable({ apis: ["Date"], now: 10000 });
        const { window } = installation(t, source, undefined, { reactive: true });
        const view = window();
        await view.read(live(output()));
        const untimed = frame([reply({}, next, null)]);
        for (let i = 0; i < 3; i++) {
            assert.equal((await view.read(untimed)).record.execution.terminal, false);
            t.mock.timers.tick(1500);
        }
        assert.deepEqual(facts(await view.read(done, true)), complete);
    });
}

for (const source of ["chat", "work"]) {
    for (const scene of ["same", "changed attempt", "wrong receipt", "other output"]) {
        test(`${source} after request close only the verified output can correct review (${scene})`, async (t) => {
            const { window } = installation(t, source, undefined, { reactive: true });
            const reader = window();
            await reader.read(live(output()));
            const terminal = await reader.read(done);
            assert.deepEqual(facts(terminal), complete);
            const id = scene === "other output" ? crypto.randomUUID() : next;
            const changed = frame([reply({ trigger_async_ux: true }, id, 26)]);
            if (scene === "changed attempt") changed.R1 = crypto.randomUUID();
            if (scene === "wrong receipt") changed.i4.requestId = crypto.randomUUID();
            reader.present(changed);
            reader.present(done);
            await reader.committed();
            const final = await window().read(done, true);
            assert.deepEqual(facts(final), scene === "same" ? held : complete);
            assert.equal(final.record.cloudHandoffTurn, scene === "same" ? turn : undefined);
        });
    }
    test(`${source} a late handoff on a different reply cannot overturn a verified success`, async (t) => {
        const { window } = installation(t, source);
        const a = window();
        await a.read(live());
        await a.read(live(output()));
        const success = frame([reply({}, crypto.randomUUID(), 26)]);
        const v = await a.peer().read(success, true);
        a.present(live(output(true)));
        await a.committed();
        assert.deepEqual(await a.saved(), v.record);
    });
    for (const signal of [true, false]) {
        test(`${source} first handoff must match the recorded input time, signal=${signal}`, async (t) => {
            const { window } = installation(t, source, undefined, { reactive: true });
            const first = window();
            const peer = first.peer();
            if (signal) await peer.read(frame());
            await first.read(live());
            const changed = structuredClone(live(output(true)));
            changed.Jv[turn].message.create_time++;
            if (signal) peer.present(changed);
            else await peer.read(changed, true);
            await peer.committed();
            assert.equal((await first.saved()).cloudHandoffTurn, undefined);
            assert.deepEqual(facts(await window().read(done, true)), complete);
        });
    }
    test(`${source} a fork visible at first read cannot persist a handoff`, async (t) => {
        const { window } = installation(t, source);
        const reader = window();
        await reader.read(live());
        const fork = live(output(true));
        const old = crypto.randomUUID();
        fork.Jv[turn].children.unshift(old);
        fork.Jv[old] = { id: old, parent: turn, children: [], message: reply({}, old, 16) };
        const attempt = await reader.peer().read(fork);
        assert.equal(attempt.record.cloudHandoffTurn, undefined);
        assert.deepEqual(facts(await window().read(done, true)), complete);
    });
}

for (const source of ["chat", "work"]) {
    test(`${source} an already subscribed peer sees the first partial output before its next snapshot`, async (t) => {
        const { window } = installation(t, source, undefined, { reactive: true });
        const first = window(),
            peer = first.peer();
        await peer.read(frame());
        await first.read(live());
        peer.present(live(output()));
        peer.present(live(output(true)));
        peer.present(live(output()));
        await peer.committed();
        assert.equal((await first.saved()).cloudHandoffTurn, turn);
        assert.deepEqual(facts(await window().read(done, true)), held);
    });
}

for (const source of ["chat", "work"]) {
    for (const stage of ["active", "closed"]) {
        const common = ["same", "fork", "attempt", "input time"];
        const scenarios =
            stage === "active" ? common : [...common, "wrong receipt", "other output"];
        for (const change of scenarios) {
            test(`${source} cached ${stage} detail cannot bypass the background attempt check (${change})`, async (t) => {
                const { window } = installation(t, source, undefined, { reactive: true });
                const first = window();
                await first.read(live());
                const peer = first.peer();
                await peer.read(live(output()), true);
                const id = change === "other output" ? crypto.randomUUID() : next;
                const value =
                    stage === "active"
                        ? live(output(true))
                        : frame([reply({ trigger_async_ux: true }, id, 26)]);
                const changed = structuredClone(value);
                if (change === "attempt") changed.R1 = crypto.randomUUID();
                if (change === "wrong receipt") changed.i4.requestId = crypto.randomUUID();
                if (change === "input time") changed.Jv[turn].message.create_time++;
                if (change === "fork") changed.Jv[turn].children.push(crypto.randomUUID());
                await peer.read(changed, true);
                const result = await window().read(done, true);
                assert.deepEqual(facts(result), change === "same" ? held : complete);
            });
        }
    }
}
