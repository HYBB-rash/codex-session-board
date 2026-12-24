import assert from "node:assert/strict";
import { after, test } from "node:test";
import {
    afterLocalDraftBinding,
    boundDraft,
    type DesktopScope,
    observeLocalDraft,
} from "./world.js";

const original = Reflect.get(globalThis, "window");
Reflect.set(globalThis, "window", globalThis);
after(() => Reflect.set(globalThis, "window", original));

async function openDraft() {
    const id = `client-new-thread:${crypto.randomUUID()}`;
    const RH = { value: id };
    const Tl = { value: null as string | null };
    const selection = { value: { type: "local", projectId: "chosen" } };
    let notify: (() => void) | undefined;
    let current = true;
    const scope: DesktopScope = {
        get: (atom) => atom.value,
        set: assert.fail,
        watch(observer) {
            notify = () => observer(scope);
            notify();
            return () => {
                notify = undefined;
            };
        },
    };
    const target = { selection, projectId: "chosen", previous: undefined, current: () => current };
    const opened = await observeLocalDraft(scope, {}, { RH, Tl }, target);
    assert.deepEqual(opened, { draftId: id });
    const owner = new AbortController();
    let calls = 0;
    return {
        read: () =>
            afterLocalDraftBinding(id, owner.signal, () => {
                calls++;
                return boundDraft(scope, id);
            }),
        calls: () => calls,
        watching: () => !!notify,
        bind(value: string) {
            Tl.value = value;
            notify?.();
        },
        cancel(reason: string) {
            if (reason === "account") current = false;
            if (reason === "runtime") owner.abort();
            if (reason === "selection") selection.value.projectId = "other";
            if (reason === "projectless") selection.value.type = "projectless";
            if (reason === "replacement") RH.value = "replacement";
            notify?.();
        },
    };
}

test("a local project draft crosses both bridge deadlines without starting a bridge request", async (context) => {
    context.mock.timers.enable({ apis: ["setTimeout"] });
    const draft = await openDraft();
    const read = draft.read();
    context.mock.timers.tick(90000);
    await Promise.resolve();
    assert.equal(draft.calls(), 0);
    const id = crypto.randomUUID();
    draft.bind(id);
    assert.equal(await read, id);
    assert.equal(draft.watching(), false);
    assert.equal(await draft.read(), null);
    assert.equal(draft.calls(), 1);
});

test("a draft bound before the board asks is rechecked against the native binding", async () => {
    const draft = await openDraft();
    const id = crypto.randomUUID();
    draft.bind(id);
    assert.equal(await draft.read(), id);
    const replaced = await openDraft();
    replaced.bind(id);
    await Promise.resolve();
    replaced.bind(crypto.randomUUID());
    assert.equal(await replaced.read(), null);
});

for (const reason of ["selection", "projectless", "replacement", "account", "runtime"]) {
    test(`local draft stops waiting on ${reason} change without querying the bridge`, async () => {
        const draft = await openDraft();
        const read = draft.read();
        draft.cancel(reason);
        draft.bind(crypto.randomUUID());
        assert.equal(await read, null);
        assert.equal(draft.watching(), false);
        assert.equal(draft.calls(), 0);
    });
}
