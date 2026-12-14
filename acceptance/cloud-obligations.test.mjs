import assert from "node:assert/strict";
import { test } from "node:test";
import {
    complete,
    facts,
    frame,
    installation,
    live,
    reply,
    running,
    session,
    turn,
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
