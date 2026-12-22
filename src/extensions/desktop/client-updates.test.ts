import assert from "node:assert/strict";
import test from "node:test";
import { observeClientUpdates } from "./client-updates.js";

const ready = { lifecycleState: "ready", isUpdateReady: true };
const source = "app-update-view.not-ready getRestartBlockers stateChanged( .delete(";
type Observer = (state: unknown) => void;
function fixture(value?: unknown) {
    let emit: Observer = () => assert.fail("missing listener");
    let count = 0;
    const slot = {
        id: "Dlyg",
        exports: {
            N(listener: Observer) {
                count++;
                emit = listener;
                listener(value);
                return () => {
                    count--;
                };
            },
        },
    };
    const modules = Object.assign(
        () => assert.fail("an update observer must not execute a module factory"),
        {
            m: { Dlyg: { toString: () => source } },
            c: { Dlyg: slot },
        },
    );
    return { modules, emit: (next: unknown) => emit(next), count: () => count };
}

test("update status replay and repeated events notify once and retire with the page", async () => {
    for (const initial of [undefined, ready]) {
        const controller = new AbortController();
        const { modules, emit, count } = fixture(initial);
        let notices = 0;
        await observeClientUpdates(
            controller.signal,
            () => notices++,
            async () => modules,
        );
        assert.equal(count(), 1);
        for (const value of [
            null,
            {},
            { lifecycleState: "ready" },
            { ...ready, isUpdateReady: false },
            { ...ready, lifecycleState: "idle" },
        ])
            emit(value);
        assert.equal(notices, initial ? 1 : 0);
        emit(ready);
        emit(ready);
        assert.equal(notices, 1);
        controller.abort();
        assert.equal(count(), 0);
        emit(ready);
        assert.equal(notices, 1);
    }
});

test("missing, changed and inherited update contracts cannot register an observer", async () => {
    const { modules, count } = fixture(ready);
    const denied = [
        { ...modules, c: {} },
        { ...modules, c: { Dlyg: { ...modules.c.Dlyg, id: "changed" } } },
        { ...modules, m: { Dlyg: { toString: () => "other" } } },
        { ...modules, c: Object.create(modules.c) },
    ];
    for (const entries of denied) {
        const inactive = Object.assign(() => assert.fail("factory"), entries);
        const controller = new AbortController();
        await observeClientUpdates(
            controller.signal,
            () => assert.fail("notification"),
            async () => inactive,
        );
        assert.equal(count(), 0);
    }
});

test("a navigation before the module resolves and a late callback after retirement stay quiet", async () => {
    const controller = new AbortController();
    const { modules, emit, count } = fixture();
    const denied = () => assert.fail("retired");
    const pending = observeClientUpdates(controller.signal, denied, async () => modules);
    controller.abort();
    await pending;
    assert.equal(count(), 0);
    const next = new AbortController();
    await observeClientUpdates(next.signal, denied, async () => modules);
    next.abort();
    emit(ready);
    assert.equal(count(), 0);
});
