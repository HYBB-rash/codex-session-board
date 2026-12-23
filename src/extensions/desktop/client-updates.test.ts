import assert from "node:assert/strict";
import test from "node:test";
import { observeClientUpdates } from "./client-updates.js";

const ready = { lifecycleState: "ready", isUpdateReady: true };
const core = "app-update-view.not-ready getRestartBlockers stateChanged( N:()=>";
const source = `${core} .add( .delete(`;
const emitter = `${core} .subscribe( .emit(`;
const dlygSource = `${emitter} ("IqdP")`;
const jax8Source = `${emitter} ("cS6K")`;
const original = "26.1212.42035";
const dlygEmitter = "26.1215.41732";
const jax8Emitter = "26.1218.51550";
type Observer = (state: unknown) => void;
function fixture(value?: unknown, id = "Dlyg", body = source) {
    let emit: Observer = () => assert.fail("missing listener");
    let count = 0;
    const slot = {
        id,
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
            m: { [id]: { toString: () => body } },
            c: { [id]: slot },
        },
    );
    return { slot, modules, emit: (next: unknown) => emit(next), count: () => count };
}

for (const [build, id, body] of [
    [original, "Dlyg", source],
    [dlygEmitter, "Dlyg", dlygSource],
    [jax8Emitter, "Jax8", jax8Source],
] as const) {
    test(`update replay and repeated events notify once and retire with the page on ${build}`, async () => {
        for (const initial of [undefined, ready]) {
            const controller = new AbortController();
            const { modules, emit, count } = fixture(initial, id, body);
            let notices = 0;
            await observeClientUpdates(
                controller.signal,
                () => notices++,
                async () => ({ build, modules }),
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
}

test("missing, changed and inherited update contracts cannot register an observer", async () => {
    const { modules, slot, count } = fixture(ready);
    const denied = [
        { ...modules, c: {} },
        { ...modules, c: { Dlyg: { ...slot, id: "changed" } } },
        { ...modules, m: { Dlyg: { toString: () => "other" } } },
        { ...modules, c: Object.create(modules.c) },
        { ...modules, m: Object.create(modules.m) },
        { ...modules, c: { Dlyg: Object.create(slot) } },
        {
            ...modules,
            c: { Dlyg: { id: "Dlyg", exports: Object.create(slot.exports) } },
        },
        {
            ...modules,
            c: { Dlyg: { id: "Dlyg", exports: { N: () => assert.fail("wrong arity") } } },
        },
    ];
    for (const entries of denied) {
        const inactive = Object.assign(() => assert.fail("factory"), entries);
        const controller = new AbortController();
        await observeClientUpdates(
            controller.signal,
            () => assert.fail("notification"),
            async () => ({ build: original, modules: inactive }),
        );
        assert.equal(count(), 0);
    }
});

test("a navigation before the module resolves and a late callback after retirement stay quiet", async () => {
    const controller = new AbortController();
    const { modules, emit, count } = fixture();
    const denied = () => assert.fail("retired");
    const pending = observeClientUpdates(controller.signal, denied, async () => ({
        build: original,
        modules,
    }));
    controller.abort();
    await pending;
    assert.equal(count(), 0);
    const next = new AbortController();
    await observeClientUpdates(next.signal, denied, async () => ({ build: original, modules }));
    next.abort();
    emit(ready);
    assert.equal(count(), 0);
});

test("a synchronous replay waits for a usable subscription and a current page", async () => {
    for (const abort of [false, true]) {
        const controller = new AbortController();
        const { modules, slot } = fixture(ready, "Jax8", jax8Source);
        let releases = 0;
        Object.assign(slot.exports, {
            N(listener: Observer) {
                listener(ready);
                if (!abort) return;
                controller.abort();
                return () => releases++;
            },
        });
        await observeClientUpdates(
            controller.signal,
            () => assert.fail("invalid replay"),
            async () => ({ build: jax8Emitter, modules }),
        );
        assert.equal(releases, abort ? 1 : 0);
    }
});

test("the update observer rejects a mismatched build, mixed listeners or competing module identities", async () => {
    const denied = () => assert.fail("unverified update");
    for (const [build, id, body] of [
        ["26.1215.40051", "Dlyg", dlygSource],
        ["ambiguous-renderer", "Jax8", jax8Source],
        [original, "Dlyg", dlygSource],
        [dlygEmitter, "Dlyg", source],
        [dlygEmitter, "Jax8", jax8Source],
        [jax8Emitter, "Dlyg", dlygSource],
        [dlygEmitter, "Dlyg", jax8Source],
        [jax8Emitter, "Jax8", dlygSource],
        [jax8Emitter, "Jax8", emitter],
        [jax8Emitter, "Jax8", jax8Source.replace(".emit(", "")],
        [jax8Emitter, "Jax8", `${jax8Source} ${source}`],
    ] as const) {
        const { modules, count } = fixture(ready, id, body);
        await observeClientUpdates(new AbortController().signal, denied, async () => ({
            build,
            modules,
        }));
        assert.equal(count(), 0);
    }
    const { modules, count } = fixture(ready, "Jax8", jax8Source);
    Object.assign(modules.m, fixture().modules.m);
    await observeClientUpdates(new AbortController().signal, denied, async () => ({
        build: jax8Emitter,
        modules,
    }));
    assert.equal(count(), 0);
});
