import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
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

function barrier() {
    const ready = Promise.withResolvers(),
        release = Promise.withResolvers();
    return {
        ready: ready.promise,
        release: release.resolve,
        hold(value) {
            ready.resolve(value);
            return release.promise;
        },
    };
}

for (const source of ["chat", "work"])
    for (const route of ["board", "sidebar"]) {
        for (const kind of ["handoff", ...Object.keys(requests)]) {
            test(`${source} ${route} reads old success during pending ${kind} commit`, async (t) => {
                const write = barrier();
                const directory = Promise.withResolvers();
                let captures = 0;
                const { window, calls } = installation(t, source, undefined, {
                    read({ action }, value) {
                        if (action === "observed-blocker") {
                            captures++;
                            return write.hold(value);
                        }
                        if (action === "client-directory" && captures) directory.resolve(value);
                    },
                });
                const view = window();
                const peer = view.peer();
                await view.read(live());
                const flagged = live(requests[kind] ?? reply({ trigger_async_ux: true }));
                view.present(flagged);
                view.present(flagged);
                const capture = await write.ready;
                assert.equal(capture.id, session);
                assert.equal(capture.activity.turnId, turn);
                assert.equal(captures, 1);
                view.present(live(reply()));
                const readers = [peer, window()];
                let settled = false;
                const checks = readers.map(async (reader) => {
                    const result = await reader.read(frame([reply()]), true);
                    settled = true;
                    assert.ok(result.card.cloudArchiveTurn);
                    return result;
                });
                const stale = await directory.promise;
                assert.equal(stale.conversations[0].activity.phase.state, "review");
                assert.equal(settled, false);
                assert.deepEqual(calls, []);
                write.release();
                await view.committed();
                for (const result of await Promise.all(checks)) {
                    if (kind === "handoff") {
                        assert.deepEqual(facts(result), [
                            "in_progress",
                            null,
                            "in_progress",
                            false,
                            true,
                        ]);
                        assert.equal(result.record.cloudHandoffTurn, turn);
                    } else {
                        assert.deepEqual(facts(result), waiting);
                        assert.deepEqual(result.record.cloudRequests, capture.activity.requests);
                        assert.match(result.card.cloudStatus, /等待你回复|等待你批准/);
                    }
                }
                assert.deepEqual(calls, []);
            });
        }
        test(`${source} ${route} rechecks the ledger at dispatch even after a terminal card was accepted`, async (t) => {
            const dispatch = barrier();
            const { window, calls } = installation(t, source, undefined, {
                archive: dispatch.hold,
            });
            const view = window(),
                peer = view.peer();
            await view.read(live());
            const success = await peer.read(frame([reply()]), true);
            assert.deepEqual(facts(success), complete);
            const sending = peer.archive(route, success);
            await dispatch.ready;
            view.present(live(reply({ trigger_async_ux: true })));
            assert.equal(view.observer.handedOff(session, turn), true);
            await view.committed();
            dispatch.release();
            await sending;
            assert.deepEqual(calls, []);
        });
    }

const child = fileURLToPath(new URL("./cloud-blocker-child.mjs", import.meta.url));
for (const source of ["chat", "work"])
    for (const kind of ["handoff", "question"])
        for (const stage of ["before", "after"]) {
            test(`${source} ${kind} SIGKILL ${stage} first blocker commit`, async (t) => {
                const { window, calls, folder } = installation(t, source);
                const result = spawnSync(
                    process.execPath,
                    [child, folder, session, source, kind, stage],
                    { encoding: "utf8" },
                );
                assert.equal(result.signal, "SIGKILL", result.stderr);
                const { turn, snapshot } = JSON.parse(result.stdout);
                const view = window();
                const saved = await view.saved();
                assert.equal(saved.execution.turnId, turn);
                assert.equal(saved.execution.terminal, false);
                const recorded =
                    kind === "handoff"
                        ? saved.cloudHandoffTurn === turn
                        : saved.execution.state === "blocked" && !!saved.cloudRequests;
                assert.equal(recorded, stage === "after");
                const replay = await view.read(snapshot, true);
                await view.archive("board", replay);
                t.diagnostic(
                    JSON.stringify({
                        source,
                        kind,
                        stage,
                        recorded,
                        replay: facts(replay),
                        tx: calls.length,
                    }),
                );
                if (recorded) {
                    assert.deepEqual(
                        facts(replay),
                        kind === "handoff"
                            ? ["in_progress", null, "in_progress", false, true]
                            : waiting,
                    );
                    assert.deepEqual(calls, [session]);
                }
            });
        }

for (const source of ["chat", "work"]) {
    test(`${source} a replacement before the observer is read needs both receipts`, async (t) => {
        const pending = barrier();
        const { window, calls } = installation(t, source, undefined, { capture: pending.hold });
        const view = window();
        const initial = await view.read(live());
        view.present(live(requests.question));
        await pending.ready;
        const newer = reply({
            codex_request_user_input: { ...question.codex_request_user_input, request_id: "other" },
        });
        view.present(live(newer));
        view.present(live(newer));
        view.present(live(reply()));
        pending.release();
        await view.committed();
        const peer = window();
        const answered = [reply(), response("question", "wrong")];
        const partial = await peer.read(live(...answered));
        const stale = await peer.read(frame([...answered, reply({}, next, 25)]));
        assert.equal(stale.card.canArchive, true);
        assert.equal((await view.archive("board", initial)).item.status, "rejected");
        t.diagnostic(
            JSON.stringify({
                requests: partial.record.cloudRequests?.length,
                partial: facts(partial),
                stale: facts(stale),
                tx: calls.length,
            }),
        );
        assert.deepEqual(calls, []);
        assert.equal(partial.record.cloudRequests.length, 2);
        assert.deepEqual(facts(partial), waiting);
        assert.deepEqual(facts(stale), waiting);
        const stillWaiting = await peer.read(live(...answered, reply({}, next, 25)));
        assert.deepEqual(facts(stillWaiting), waiting);
        assert.deepEqual(stillWaiting.record, partial.record);
        const all = [
            ...answered,
            response("question", "correct", crypto.randomUUID()),
            reply({}, next, 25),
        ];
        assert.deepEqual(facts(await peer.read(live(...all))), running);
        assert.deepEqual(facts(await view.read(live(...all))), running);
        const done = await view.read(frame(all));
        assert.deepEqual(facts(done), complete);
        await view.archive("sidebar", done);
        assert.deepEqual(calls, [session]);
    });
}

async function verifyBlockerBinding(t, source) {
    const observed = [];
    const { window, calls } = installation(t, source, undefined, {
        read({ action }, value) {
            if (action === "observed-blocker") observed.push(value);
        },
    });
    const view = window(),
        peer = view.peer();
    const initial = await view.read(live());
    await view.notify();
    assert.deepEqual(observed, [null]);
    const message = reply({ ...question, trigger_async_ux: true });
    view.present({ ...live(message), R1: crypto.randomUUID() });
    assert.equal(view.observer.handedOff(session, turn), undefined);
    await view.notify();
    assert.deepEqual(observed, [null, null]);
    assert.deepEqual(await peer.saved(), initial.record);
    const done = await peer.read(frame([reply()]));
    assert.deepEqual(facts(done), complete);
    await peer.archive("board", done);
    assert.deepEqual(calls, [session]);
}

test("only a verified bound output can create a cross-window blocker", async (t) => {
    for (const source of ["chat", "work"]) await verifyBlockerBinding(t, source);
});

test("work rejects a mismatched attempt before it can block another window", (t) =>
    verifyBlockerBinding(t, "work"));
