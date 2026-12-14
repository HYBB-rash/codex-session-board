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
