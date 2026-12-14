import assert from "node:assert/strict";
import { test } from "node:test";
import {
    complete,
    facts,
    frame,
    installation,
    live,
    next,
    question,
    reply,
    requests,
    response,
    running,
    session,
    turn,
    waiting,
} from "./cloud-obligations.mjs";

for (const source of ["chat", "work"]) {
    for (const route of ["board", "sidebar"]) {
        test(`${source} ${route} sends exactly one native archive for a dated bound reply`, async (t) => {
            const { window, calls } = installation(t, source);
            const view = window();
            assert.deepEqual(facts(await view.read(live())), running);
            assert(view.observer.has(session));
            view.present(live(reply()));
            const done = await view.read(frame([reply()]));
            assert.deepEqual(facts(done), complete);
            assert.equal(done.record.execution.turnId, turn);
            assert.equal(calls.length, 0);
            const result = await view.archive(route, done);
            assert.equal(result.item.status, "archived", JSON.stringify(result));
            assert.deepEqual(calls, [session]);
        });
    }
}
const held = ["in_progress", null, "in_progress", false, false];
for (const source of ["chat", "work"]) {
    for (const mode of ["restart", "peer", "closed"]) {
        for (const route of ["board", "sidebar"]) {
            test(`${source} ${route} holds a transient handoff across ${mode}`, async (t) => {
                const { window, calls } = installation(t, source);
                const view = window();
                const peer = mode === "peer" ? view.peer() : null;
                assert.deepEqual(facts(await view.read(live())), running);
                view.present(live(reply({ trigger_async_ux: true })));
                assert.equal(view.observer.handedOff(session, turn), true);
                const cleared = await view.read(live(reply()));
                const success = frame([reply()]);
                if (mode === "closed") assert.deepEqual(facts(await view.read(success)), held);
                const other = peer ?? window();
                const result = await other.read(success, !!peer);
                const attempt = await other.archive(route, result);
                t.diagnostic(
                    JSON.stringify({
                        during: facts(cleared),
                        persisted: !!cleared.record.cloudHandoffTurn,
                        after: facts(result),
                        sent: calls.length,
                    }),
                );
                assert.equal(calls.length, 0);
                assert.equal(attempt.item.status, "rejected");
                assert.equal(cleared.record.cloudHandoffTurn, turn);
                assert.deepEqual(facts(cleared), running);
                assert.equal(result.record.cloudHandoffTurn, turn);
                assert.deepEqual(facts(result), held);
                assert.deepEqual(facts(await other.read(success)), held);
                assert.equal(calls.length, 0);
            });
        }
    }
}

for (const source of ["chat", "work"]) {
    for (const route of ["board", "sidebar"]) {
        for (const [kind, pending] of Object.entries(requests)) {
            test(`${source} ${route} retains ${kind} through in-place generation and success`, async (t) => {
                const { window, calls } = installation(t, source);
                const view = window();
                assert.deepEqual(facts(await view.read(live())), running);
                const blocked = await view.read(live(pending));
                assert.deepEqual(facts(blocked), waiting);
                const erased = await view.read(live(reply()));
                const success = frame([reply()]);
                const result = await view.read(success);
                const attempt = await view.archive(route, result);
                t.diagnostic(
                    JSON.stringify({
                        blocked: facts(blocked),
                        erased: facts(erased),
                        after: facts(result),
                        sent: calls.length,
                    }),
                );
                assert.equal(calls.length, 0);
                assert.equal(attempt.item.status, "rejected");
                const other = window();
                const replay = await other.read(success, true);
                for (const snapshot of [erased, result, replay]) {
                    assert.deepEqual(facts(snapshot), waiting);
                    assert.deepEqual(snapshot.record, blocked.record);
                    assert.equal(snapshot.card.cloudArchiveTurn, undefined);
                }
                assert.equal((await other.archive(route, replay)).item.status, "rejected");
                assert.equal(calls.length, 0);
            });
        }
    }
}

for (const source of ["chat", "work"]) {
    for (const route of ["board", "sidebar"]) {
        for (const [kind, pending] of Object.entries(requests)) {
            test(`${source} ${route} resumes ${kind} after restart only for matching receipts and a later output`, async (t) => {
                const { window, calls } = installation(t, source);
                const view = window();
                await view.read(live());
                const blocked = await view.read(live(pending));
                assert.deepEqual(facts(blocked), waiting);
                const other = window();
                for (const action of kind === "async"
                    ? ["wrong", "partial", "partial"]
                    : ["wrong", "wrong"]) {
                    const wrong = await other.read(live(reply(), response(kind, action)));
                    assert.deepEqual(facts(wrong), waiting);
                    assert.equal(wrong.record.version, blocked.record.version);
                    assert.equal((await other.archive(route, wrong)).item.status, "rejected");
                }
                const path = [reply(), response(kind)];
                const resumed = await other.read(live(...path));
                assert.deepEqual(facts(resumed), running);
                assert.doesNotMatch(JSON.stringify(resumed.record), /private reply|First|Second/);
                const peer = other.peer();
                const old = await peer.read(frame([reply()]), true);
                assert.equal(old.card.canArchive, false);
                assert.equal(old.record.execution.terminal, false);
                assert.equal((await peer.archive(route, old)).item.status, "rejected");
                const output = reply({}, next, 24);
                const active = await other.read(live(...path, output));
                assert.deepEqual(facts(active), running);
                const done = await other.read(frame([...path, output]));
                assert.deepEqual(facts(done), complete);
                assert.equal(done.card.cloudArchiveTurn.messageId, next);
                assert.equal(done.record.cloudRequests, undefined);
                assert.equal(done.record.inputVersion, 1);
                assert.equal(calls.length, 0);
                assert.equal((await other.archive(route, done)).item.status, "archived");
                assert.deepEqual(calls, [session]);
            });
        }
    }
}

for (const source of ["chat", "work"]) {
    test(`${source} reusing a message for another request cannot erase the original wait`, async (t) => {
        const { window, calls } = installation(t, source);
        const view = window();
        const original = await view.read(live(requests.question));
        const other = reply({
            codex_request_user_input: { ...question.codex_request_user_input, request_id: "other" },
        });
        const replacement = await view.read(live(other));
        assert.equal(replacement.record.version, original.record.version + 1);
        assert.equal(replacement.record.cloudRequests.length, 2);
        const latest = response("question", "wrong");
        const current = await view.read(live(other, latest));
        assert.deepEqual(facts(current), waiting);
        const stale = await window().read(frame([other, latest, reply({}, next, 24)]));
        assert.deepEqual(facts(stale), waiting);
        await view.archive("sidebar", current);
        assert.equal(calls.length, 0);
        const again = await view.read(
            live(other, latest, response("question", "correct", crypto.randomUUID())),
        );
        assert.deepEqual(facts(again), running);
    });
}

for (const source of ["chat", "work"]) {
    for (const route of ["board", "sidebar"]) {
        for (const end of ["dated", "checking", "untimed"]) {
            test(`${source} ${route} corrects ${end} on a late question with the original stream still bound`, async (t) => {
                t.mock.timers.enable({ apis: ["Date"], now: 100000 });
                const { window, calls } = installation(t, source);
                const view = window();
                assert.deepEqual(facts(await view.read(live())), running);
                const time = end === "dated" ? 21 : null;
                view.present(live(reply({}, undefined, time)));
                const success = frame([reply({}, undefined, time)]);
                let done = await view.read(success);
                if (time === null) {
                    assert.match(done.card.cloudStatus, /正在核对/);
                    assert.equal(done.card.canArchive, false);
                    assert.equal(done.record.execution.terminal, false);
                    if (end === "untimed") {
                        t.mock.timers.tick(1400);
                        done = await view.read(success);
                        assert.deepEqual(facts(done), ["review", "review", "review", true, false]);
                        assert.equal(done.record.execution.at, null);
                    }
                } else assert.deepEqual(facts(done), complete);
                assert(view.observer.has(session));
                const update = frame([reply(question, undefined, time)]);
                const blocked = await view.read(update);
                const repeated = await view.read(update);
                await view.archive(route, done);
                await view.archive(route, repeated);
                t.mock.timers.tick(1500);
                const replay = await view.read(success);
                await view.archive(route, replay);
                const dated = await view.read(frame([reply()]));
                await view.archive(route, dated);
                t.diagnostic(
                    JSON.stringify({
                        done: facts(done),
                        blocked: facts(blocked),
                        after: facts(replay),
                        sent: calls.length,
                    }),
                );
                assert.equal(calls.length, 0);
                assert.deepEqual(facts(blocked), waiting);
                assert.equal(blocked.record.version, done.record.version + 1);
                for (const read of [repeated, replay, dated]) {
                    assert.deepEqual(facts(read), waiting);
                    assert.deepEqual(read.record, blocked.record);
                }
            });
        }
    }
}
