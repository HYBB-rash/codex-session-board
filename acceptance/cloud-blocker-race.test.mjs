import assert from "node:assert/strict";
import { test } from "node:test";
import {
    complete,
    facts,
    frame,
    installation,
    live,
    reply,
    requests,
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
                    await reader.archive(route, result);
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
                            false,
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
