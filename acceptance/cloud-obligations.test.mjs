import assert from "node:assert/strict";
import { test } from "node:test";
import {
    complete,
    facts,
    frame,
    installation,
    live,
    next,
    output,
    prompt,
    question,
    reply,
    requests,
    response,
    running,
    session,
    transferred,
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
                assert.deepEqual(facts(cleared), transferred);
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
                assert.equal(old.card.canArchive, true);
                assert.equal(old.record.execution.terminal, false);
                assert.ok(old.card.cloudArchiveTurn);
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
                    assert.equal(done.card.canArchive, true);
                    assert.equal(done.record.execution.terminal, false);
                    if (end === "untimed") {
                        t.mock.timers.tick(1400);
                        done = await view.read(success);
                        assert.deepEqual(facts(done), ["review", "review", "review", true, true]);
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

for (const source of ["chat", "work"]) {
    for (const origin of ["wait", "handoff", "late"]) {
        test(`${source} ${origin} respects manual placement and yields only to a verified new turn`, async (t) => {
            t.mock.timers.enable({ apis: ["Date"], now: 100000 });
            const { window, calls } = installation(t, source);
            const view = window();
            const initial = await view.read(live());
            view.present(live(reply()));
            const card = origin === "late" ? await view.read(frame([reply()])) : initial;
            await view.defer(card);
            const hold =
                origin === "handoff"
                    ? live(reply({ trigger_async_ux: true }))
                    : origin === "late"
                      ? frame([requests.question])
                      : live(requests.question);
            const current = await view.read(hold);
            assert.equal(current.card.state, "deferred");
            assert.equal(current.record.execution.terminal, false);
            assert.equal(current.card.canArchive, false);
            assert.equal(
                current.card.cloudExecution,
                origin === "handoff" ? "in_progress" : "blocked",
            );
            const other = window();
            const old = await other.read(frame([reply()]), true);
            assert.equal(old.card.state, "deferred");
            assert.equal(old.card.canArchive, false);
            const following = { ...prompt, id: crypto.randomUUID(), create_time: 115 };
            const later = {
                input: following.id,
                stream: crypto.randomUUID(),
                epoch: crypto.randomUUID(),
            };
            const path = [reply(), following];
            const started = await other.read(frame(path, { ...later, active: true }));
            assert.deepEqual(facts(started), running);
            assert.equal(started.record.note, "retain");
            assert.equal(started.record.inputVersion, 2);
            assert.equal(started.record.cloudRequests, undefined);
            assert.equal(started.record.cloudHandoffTurn, undefined);
            const final = [...path, { ...reply({}, next, 120), create_time: 116 }];
            other.present(frame(final, { ...later, active: true }));
            const done = await other.read(frame(final, later));
            assert.deepEqual(facts(done), complete);
            const delayed = await view.read(hold);
            assert.deepEqual(delayed.record, done.record);
            assert.equal(delayed.card.canArchive, false);
            assert.equal((await view.archive("board", delayed)).item.status, "rejected");
            assert.equal(calls.length, 0);
            assert.equal((await other.archive("sidebar", done)).item.status, "archived");
            assert.deepEqual(calls, [session]);
        });
    }
    test(`${source} strict untimed completion preserves archive access across a dated backfill`, async (t) => {
        t.mock.timers.enable({ apis: ["Date"], now: 100000 });
        const { window, calls } = installation(t, source);
        const view = window();
        await view.read(live());
        const message = reply({}, output, null);
        view.present(live(message));
        await view.read(frame([message]));
        t.mock.timers.tick(1200);
        const checked = await view.read(frame([message]));
        assert.deepEqual(facts(checked), ["review", "review", "review", true, true]);
        assert.equal(calls.length, 0);
        await view.defer(checked);
        const chosen = await view.read(frame([message]));
        const dated = await view.read(frame([reply()]));
        assert.deepEqual(facts(dated), ["deferred", "review", "review", true, true]);
        assert.equal(dated.record.version, chosen.record.version + 1);
        assert.equal(dated.record.execution.key, checked.record.execution.key);
        assert.deepEqual((await view.read(frame([reply()]))).record, dated.record);
        assert.equal((await view.archive("board", dated)).item.status, "archived");
        assert.deepEqual(calls, [session]);
    });
}

for (const source of ["chat", "work"]) {
    for (const route of ["board", "sidebar"]) {
        test(`${source} ${route} revalidates a previously eligible card after another window records the correction`, async (t) => {
            const { window, calls } = installation(t, source);
            const view = window();
            const peer = view.peer();
            const success = frame([reply()]);
            const done = await view.read(success);
            assert.deepEqual(facts(done), complete);
            const correction = await peer.read(frame([requests.question]), true);
            assert.deepEqual(facts(correction), waiting);
            assert.equal((await view.archive(route, done)).item.status, "rejected");
            const replay = await view.read(success);
            assert.deepEqual(facts(replay), waiting);
            assert.deepEqual(replay.record, correction.record);
            assert.equal((await view.archive(route, replay)).item.status, "rejected");
            assert.deepEqual(calls, []);
        });
        test(`${source} ${route} continues a corrected closed request with a new attempt`, async (t) => {
            const { window, calls } = installation(t, source);
            const view = window();
            await view.read(live());
            view.present(live(reply()));
            const done = await view.read(frame([reply()]));
            assert.deepEqual(facts(done), complete);
            const corrected = await view.read(frame([requests.question]));
            assert.deepEqual(facts(corrected), waiting);
            const fresh = { stream: crypto.randomUUID(), epoch: crypto.randomUUID() };
            const liveAgain = (messages) => frame(messages, { ...fresh, active: true });
            const wrong = await view.read(liveAgain([reply(), response("question", "wrong")]));
            assert.deepEqual(facts(wrong), waiting);
            await view.archive(route, done);
            const path = [reply(), response("question")];
            assert.deepEqual(facts(await view.read(liveAgain(path))), running);
            path.push(reply({}, next, 25));
            view.present(liveAgain(path));
            const result = await view.read(frame(path, fresh));
            assert.deepEqual(facts(result), complete);
            assert.equal(result.record.inputVersion, 1);
            assert.equal(calls.length, 0);
            assert.equal((await view.archive(route, result)).item.status, "archived");
            assert.deepEqual(calls, [session]);
        });
    }
}

for (const source of ["chat", "work"]) {
    for (const route of ["board", "sidebar"]) {
        test(`${source} ${route} persists an observed handoff when the visible tree disappears before the coalesced check`, async (t) => {
            const { window, calls } = installation(t, source);
            const view = window();
            await view.read(live());
            view.present(live(reply({ trigger_async_ux: true })));
            assert(view.observer.handedOff(session, turn));
            const lost = await view.read({ ...live(), Jv: null, Od: null });
            const other = window();
            const old = await other.read(frame([reply()]));
            await other.archive(route, old);
            assert.equal(calls.length, 0);
            assert.equal(lost.record.cloudHandoffTurn, turn);
            assert.deepEqual(facts(old), held);
        });
        test(`${source} ${route} an exact detail can correct a stale selected message on the same branch`, async (t) => {
            const { window, calls } = installation(t, source);
            const view = window();
            await view.read(live());
            view.present(live(reply()));
            const success = frame([reply()]);
            const done = await view.read(success);
            assert.deepEqual(facts(done), complete);
            const corrected = await view.read(success, frame([requests.question]));
            await view.archive(route, done);
            assert.equal(calls.length, 0);
            assert.deepEqual(facts(corrected), waiting);
            const other = window();
            const stale = await other.read(success);
            assert.deepEqual(facts(stale), waiting);
            await other.archive(route, stale);
            assert.equal(calls.length, 0);
        });
    }
}

for (const source of ["chat", "work"]) {
    test(`${source} only the selected message can inherit a detail correction in a fresh window`, async (t) => {
        const { window, calls } = installation(t, source);
        const first = window();
        const success = frame([reply()]);
        const done = await first.read(success);
        assert.deepEqual(facts(done), complete);
        const peer = first.peer();
        const unrelated = await peer.read(success, frame([reply(question, next)]));
        assert.equal(unrelated.record.execution.terminal, true);
        assert.equal(unrelated.card.canArchive, true);
        const corrected = await peer.read(success, frame([requests.question]));
        assert.deepEqual(facts(corrected), waiting);
        await first.archive("board", done);
        assert.equal(calls.length, 0);
    });
}

for (const source of ["chat", "work"]) {
    test(`${source} verified sparse replies preserve manual choices and preserve archive access across backfill`, async (t) => {
        t.mock.timers.enable({ apis: ["Date"], now: 100000 });
        let checks = 0;
        const { window, calls } = installation(t, source, (id, input, message, prior) => {
            assert.deepEqual([id, input, message], [session, turn, output]);
            assert(prior.has(input) && !prior.has(message));
            checks++;
            return true;
        });
        const view = window();
        await view.read(live());
        const message = { ...reply({}, output, null), metadata: {} };
        view.present(live(message));
        const first = await view.read(frame([message]), true);
        assert.equal(first.card.cloudExecution, undefined);
        assert.equal(first.card.canArchive, true);
        t.mock.timers.tick(1200);
        const done = await view.read(frame([message]), true);
        assert.equal(checks, 2);
        assert.deepEqual(facts(done), ["review", "review", "review", true, true]);
        assert.equal(done.record.execution.at, null);
        assert.equal(calls.length, 0);
        await view.defer(done);
        const chosen = await view.read(frame([message]));
        const dated = await view.read(frame([{ ...message, update_time: 21 }]));
        assert.deepEqual(facts(dated), ["deferred", "review", "review", true, true]);
        assert.equal(dated.record.version, chosen.record.version + 1);
        assert.equal(dated.record.execution.key, done.record.execution.key);
        assert.equal((await view.archive("sidebar", dated)).item.status, "archived");
        assert.deepEqual(calls, [session]);
    });
    test(`${source} a negative intermediate read restarts sparse reply confirmation`, async (t) => {
        t.mock.timers.enable({ apis: ["Date"], now: 100000 });
        const { window, calls } = installation(t, source, () => true);
        const view = window();
        const message = { ...reply({}, output, null), metadata: {} };
        const result = frame([message]);
        await view.read(live());
        view.present(live(message));
        assert.equal((await view.read(result)).card.cloudExecution, undefined);
        t.mock.timers.tick(1000);
        const partial = reply({ is_complete: false }, output, null);
        assert.equal((await view.read(frame([partial]))).card.cloudExecution, undefined);
        assert.equal((await view.read(result)).card.cloudExecution, undefined);
        t.mock.timers.tick(1100);
        assert.equal((await view.read(frame([partial]), true)).card.cloudExecution, undefined);
        assert.equal((await view.read(result, true)).card.cloudExecution, undefined);
        t.mock.timers.tick(1100);
        assert.deepEqual(facts(await view.read(result)), [
            "review",
            "review",
            "review",
            true,
            true,
        ]);
        assert.equal(calls.length, 0);
    });
}

for (const source of ["work", "chat"]) {
    for (const route of ["board", "sidebar"]) {
        test(`${source} ${route} archives a historical summary manually placed in review without a single observed input`, async (t) => {
            const { window, calls, feedback } = installation(t, source);
            const view = window();
            const initial = await view.read("summary");
            assert.equal(initial.record, undefined);
            await view.place(initial, "review");
            const reopened = window();
            const actual = await reopened.read("summary");
            assert.deepEqual(facts(actual), ["review", null, null, null, true]);
            assert.equal(actual.card.inputVersion, 0);
            assert.equal(actual.card.manual, true);
            assert.deepEqual(calls, []);
            assert.equal((await reopened.archive(route, actual)).item.status, "archived");
            assert.deepEqual(calls, [session]);
            assert.deepEqual(feedback, [session]);
            assert.deepEqual(await reopened.saved(), actual.record);
        });
        test(`${source} ${route} a new input after the click invalidates a summary at the same directory time`, async (t) => {
            const { window, calls } = installation(t, source);
            const view = window();
            const initial = await view.read("summary");
            view.present(live());
            assert.equal((await view.archive(route, initial)).item.status, "rejected");
            assert.deepEqual(calls, []);
        });
    }
}
