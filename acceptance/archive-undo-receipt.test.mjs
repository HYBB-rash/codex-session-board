import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudArchiveUndone } from "../dist/extensions/desktop/cloud-archive.js";
import { facts, installation, session } from "./cloud-obligations.mjs";

async function prepare(t, source, received, options = {}) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, "window");
    const events = new EventTarget();
    Object.defineProperty(globalThis, "window", { value: events, configurable: true });
    t.after(() => {
        if (prior) Object.defineProperty(globalThis, "window", prior);
        else Reflect.deleteProperty(globalThis, "window");
    });
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const reads = [],
        callbacks = [];
    let observed;
    const app = installation(t, source, undefined, {
        trackPending: true,
        events: options.events,
        feedback(target) {
            callbacks.push(target.onArchiveUndoSuccess);
        },
        read(command, value) {
            if (command.action === "read") {
                reads.push([value.id, value.archived, !!value.storedOnly]);
                return options.read?.(command, value);
            }
            if (command.action === "change" && value.status === "confirmed")
                return received(callbacks.at(-1));
        },
    });
    const initial = app.window();
    await initial.place(await initial.read("summary"), "review");
    const view = app.window();
    const selection = await view.read("summary");
    assert.deepEqual(facts(selection), ["review", null, null, null, true]);
    assert.equal(selection.card.inputVersion, 0);
    assert.equal(selection.card.manual, true);
    events.addEventListener(cloudArchiveUndone, ({ detail }) => {
        observed = view.observeUndo(detail);
    });
    const undo = (index = 0) => {
        observed = undefined;
        callbacks[index]();
        assert.ok(observed);
        return observed;
    };
    return { app, view, selection, reads, undo };
}

function lostReceipt() {
    throw new Error("Native action succeeded but its reply was lost");
}

async function verifyReopened(t, { app, view, selection }) {
    await view.snapshot();
    t.mock.timers.tick(60_000);
    await view.snapshot();
    const reopened = app.window();
    reopened.present("summary");
    t.mock.timers.tick(540_000);
    await reopened.snapshot();
    t.mock.timers.tick(85_800_000);
    const snapshot = await reopened.snapshot();
    const pending = await reopened.pending();
    const card = snapshot.sessions.find((item) => item.threadId === session);
    const recovery = snapshot.recoveringSessions?.find((item) => item.threadId === session);
    assert.deepEqual(app.calls, [session]);
    assert.deepEqual(
        {
            pending: pending.length,
            reason: recovery?.reason,
            state: card?.state,
            canArchive: card?.canArchive,
        },
        { pending: 0, reason: undefined, state: "review", canArchive: true },
    );
    assert.deepEqual(await reopened.saved(), selection.record);
    await reopened.place({ card }, "blocked");
    const changed = await reopened.read("summary");
    assert.equal(changed.card.state, "blocked");
    return { reopened, changed };
}

for (const source of ["work", "chat"]) {
    for (const route of ["board", "sidebar"]) {
        for (const lost of [false, true]) {
            const receipt = lost ? "lost" : "delivered";
            test(`${source} ${route} recovers after native Undo with a ${receipt} receipt`, async (t) => {
                let first = true;
                const sample = await prepare(t, source, () => {
                    if (first && lost) lostReceipt();
                });
                const { view, selection, reads, undo } = sample;
                const result = await view.archive(route, selection);
                first = false;
                assert.equal(result.item.status, lost ? "awaiting" : "archived");
                const beforeUndo = reads.length;
                await undo();
                const { reopened, changed } = await verifyReopened(t, sample);
                assert.ok(
                    reads
                        .slice(beforeUndo)
                        .some(([id, archived, stored]) => id === session && !archived && !stored),
                );
                assert.equal((await reopened.archive(route, changed)).item.status, "archived");
                assert.deepEqual(sample.app.calls, [session, session]);
                assert.deepEqual(await reopened.pending(), []);
            });
        }
    }
}

test("an older Undo and stale active reads cannot authorize another archive", async (t) => {
    const { view, selection, undo, app } = await prepare(t, "work", lostReceipt);
    await view.archive("board", selection);
    await undo();
    const next = await view.read("summary");
    await view.archive("sidebar", next);
    await assert.rejects(undo(0));
    t.mock.timers.tick(86_400_000);
    const peer = view.peer();
    peer.present("summary");
    for (const window of [view, peer, app.window()]) {
        window.present("summary");
        const snapshot = await window.snapshot();
        assert.equal(snapshot.sessions.length, 0);
        assert.equal(snapshot.recoveringSessions.length, 1);
        assert.equal((await window.pending()).length, 1);
    }
    assert.deepEqual(app.calls, [session, session]);
    await undo(1);
    assert.equal((await peer.read("summary")).card.canArchive, true);
    assert.deepEqual(await peer.pending(), []);
});

async function undoBeforeReceipt(t, source, lost) {
    const released = Promise.withResolvers();
    const started = Promise.withResolvers();
    const sample = await prepare(t, source, async (undo) => {
        undo();
        started.resolve();
        await released.promise;
        if (lost) lostReceipt();
    });
    const { view, selection } = sample;
    const result = view.archive("board", selection);
    await started.promise;
    const peer = view.peer();
    peer.present("summary");
    assert.equal((await peer.snapshot()).sessions.length, 0);
    assert.equal((await peer.pending()).length, 1);
    released.resolve();
    assert.equal((await result).item.status, "rejected");
    assert.deepEqual(await view.pending(), []);
    await verifyReopened(t, sample);
}

for (const lost of [true, false]) {
    const receipt = lost ? "absent" : "overdue";
    test(`native Undo precedes an ${receipt} archive receipt`, (t) =>
        undoBeforeReceipt(t, "chat", lost));
    test(`work native Undo precedes an ${receipt} archive receipt`, (t) =>
        undoBeforeReceipt(t, "work", lost));
}

test("a peer holding the lost intent unlocks on the matching native Undo revision without another list scan", async (t) => {
    const revisions = [];
    const { view, selection, undo } = await prepare(t, "work", lostReceipt, {
        events: { confirmation: (revision) => revisions.push(revision), recordsChanged() {} },
    });
    await view.archive("sidebar", selection);
    const peer = view.peer();
    peer.present("summary");
    assert.equal((await peer.snapshot()).recoveringSessions.length, 1);
    await undo();
    assert.deepEqual(revisions, [1]);
    await peer.receive(revisions[0]);
    assert.equal((await peer.snapshot(false)).sessions[0]?.canArchive, true);
    await peer.place({ card: (await peer.snapshot(false)).sessions[0] }, "blocked");
    await peer.receive(revisions[0]);
    assert.equal((await view.read("summary")).card.state, "blocked");
});

for (const lost of [false, true])
    test(`Undo can outlast its first failed read with a ${lost ? "lost" : "delivered"} archive reply`, async (t) => {
        let unavailable = true;
        const { view, selection, undo, app } = await prepare(
            t,
            "work",
            lost ? lostReceipt : () => {},
            {
                read(command) {
                    if (command.archiveVisit && unavailable) throw Error("not attached");
                },
            },
        );
        await view.archive("board", selection);
        await assert.rejects(undo());
        assert.equal((await view.snapshot()).sessions.length, 0);
        unavailable = false;
        const ready = await view.snapshot();
        assert.equal(ready.sessions[0]?.canArchive, true);
        assert.deepEqual(await view.pending(), []);
        assert.deepEqual(app.calls, [session]);
    });
