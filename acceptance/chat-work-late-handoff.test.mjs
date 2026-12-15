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

function flaggedReply(closed, scene) {
    const flag = structuredClone(
        closed ? frame([reply({ trigger_async_ux: true }, next, 26)]) : live(output(true)),
    );
    if (scene === "wrong attempt") flag.R1 = crypto.randomUUID();
    if (scene === "wrong request") {
        if (closed) flag.i4.requestId = crypto.randomUUID();
        else flag.LT = crypto.randomUUID();
    }
    if (scene === "fork") flag.Jv[turn].children.push(crypto.randomUUID());
    return flag;
}

for (const source of ["chat", "work"]) {
    for (const closed of [false, true]) {
        for (const fromInput of [false, true]) {
            for (const scene of ["stronger", "overlap", "wrong attempt", "wrong request", "fork"]) {
                test(`${source} handoff after busy status (${scene}, closed=${closed}, fromInput=${fromInput})`, async (t) => {
                    const reads = [];
                    const { window, calls } = installation(t, source, undefined, {
                        reactive: !fromInput,
                        read({ action }, row) {
                            if (action === "observed-blocker")
                                reads.push(row.activity.handoffMessage);
                        },
                    });
                    const first = window();
                    await first.read(live());
                    const reader = fromInput ? first : first.peer();
                    const partial = live(output());
                    await reader.read(partial);
                    const initial = closed
                        ? await reader.read(done)
                        : await first.peer().read(done, true);
                    assert.deepEqual(facts(initial), complete);
                    const base = closed ? done : partial;
                    const publish = async (value, status = null) => {
                        reader.present({ ...value, r4: status });
                        await reader.committed();
                    };
                    await publish(base, 7);
                    await publish(base, 5);
                    assert.deepEqual(await reader.saved(), initial.record);
                    const flag = flaggedReply(closed, scene);
                    const status = scene === "stronger" ? null : 6;
                    for (let i = 0; i < 2; i++) {
                        await publish(flag, status);
                        await publish(base, status);
                    }
                    await publish(base);
                    const valid = scene === "stronger" || scene === "overlap";
                    const saved = await reader.saved();
                    assert.deepEqual(reads, valid ? [undefined, next] : [undefined]);
                    if (!valid) assert.deepEqual(saved, initial.record);
                    else assert.equal(saved.version, initial.record.version + 1);
                    const reopened = await window().read(done, true);
                    assert.deepEqual(facts(reopened), valid ? held : complete);
                    assert.deepEqual(reopened.record, saved);
                    assert.deepEqual(calls, []);
                });
            }
        }
    }

    for (const [promptTime, replyTime] of [
        [10, 10],
        [10, 15],
        [10, 26],
        [11, 15],
        [20, 15],
        [10, 9],
        [10, 27],
    ]) {
        test(`${source} late handoff verifies stored input and reply times (${promptTime}, ${replyTime})`, async (t) => {
            const { window, calls } = installation(t, source, undefined, { reactive: true });
            const original = window();
            await original.read(live());
            await original.read(live(output()));
            const success = await original.read(done, true);
            assert.deepEqual(facts(success), complete);
            const restored = window();
            const changed = structuredClone(live(output(true)));
            changed.Jv[turn].message.create_time = promptTime;
            changed.Jv[next].message.create_time = replyTime;
            await restored.read(changed);
            await restored.committed();
            const reopened = await window().read(done, true);
            const valid = promptTime === 10 && replyTime >= promptTime && replyTime <= 26;
            assert.deepEqual(facts(reopened), valid ? held : complete);
            if (!valid) assert.deepEqual(reopened.record, success.record);
            assert.deepEqual(calls, []);
        });
    }
}

for (const source of ["chat", "work"]) {
    for (const status of [5, 6, 7]) {
        for (const conflict of ["none", "receipt", "activity"]) {
            test(`${source} closed reply while native status ${status} is busy, conflict=${conflict}`, async (t) => {
                const { window } = installation(t, source, undefined, { reactive: true });
                const reader = window();
                await reader.read(live(output()));
                const initial = await reader.read(done);
                assert.deepEqual(facts(initial), complete);
                const asyncTurn = source === "chat" && status !== 7;
                const busy = {
                    r4: status,
                    H: asyncTurn,
                    xG: asyncTurn || status === 7,
                    F1: asyncTurn ? "active-async-turn" : "idle",
                };
                reader.present({ ...done, ...busy });
                await reader.committed();
                assert.deepEqual(await reader.saved(), initial.record);
                const signal = { ...flaggedReply(true, "overlap"), ...busy };
                if (conflict === "receipt") signal.rG.streamRequestId = crypto.randomUUID();
                if (conflict === "activity") signal.F1 = "streaming";
                reader.present(signal);
                reader.present({ ...done, ...busy });
                reader.present({ ...done, r4: null });
                await reader.committed();
                const final = await window().read(done, true);
                assert.deepEqual(facts(final), conflict === "none" ? held : complete);
                if (conflict !== "none") assert.deepEqual(final.record, initial.record);
            });
        }
    }
}
