import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudConversation } from "../cloud-directory.js";
import { parseCloudRequest } from "./cloud.js";
import {
    type ArchiveModule,
    clientArchive,
    finishedArchives,
    nativeUndo,
} from "./cloud-archive.js";

const owner = {
    accountId: "workspace",
    userId: "user",
    generation: crypto.randomUUID(),
    archiveReceipt: crypto.randomUUID(),
};
const source = cloudConversation({
    id: crypto.randomUUID(),
    is_archived: false,
    conversation_origin: "tpp",
});
const scope = { get: <T>(atom: { value: T }) => atom.value, set: undefined };
const history = {
    action: "sync-page",
    run: crypto.randomUUID(),
    page: { kind: "history", archived: false, offset: 0 },
} as const;

function native() {
    let busy = false;
    let feedback: Parameters<NonNullable<ArchiveModule["q"]>>[2];
    const actions: ArchiveModule = {
        Ad: () => !busy,
        Vv: () => undefined,
        V6: { value: "regular" },
        Kw: { value: owner.userId },
        MS: { value: false },
        eZ: () => true,
        q(_, id, callbacks) {
            assert.equal(id, source.id);
            busy = true;
            feedback = callbacks;
        },
    };
    const sent = clientArchive(scope, () => actions, actions, owner, source)();
    return {
        sent,
        callbacks: () => feedback,
        busy(value: boolean) {
            busy = value;
        },
        completed: (account = owner) => finishedArchives(history, account, scope, () => actions),
    };
}

test("a native archive must complete and become idle before its history receipt is usable", async (t) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() });
    t.after(() => {
        if (previous) Object.defineProperty(globalThis, "window", previous);
        else Reflect.deleteProperty(globalThis, "window");
    });
    const app = native();
    app.busy(false);
    assert.deepEqual(app.completed(), []);
    app.busy(true);
    app.callbacks().onManualArchiveSuccess();
    assert.equal(await app.sent, "archived");
    assert.deepEqual(app.completed(), []);
    app.busy(false);
    assert.deepEqual(app.completed(), [owner.archiveReceipt]);
    const read = (identity = owner) => nativeUndo(identity, source.id, identity.generation);
    assert.equal(read(), undefined);
    app.callbacks().onArchiveUndoSuccess();
    app.callbacks().onManualArchiveSuccess();
    assert.equal(read()?.receipt, owner.archiveReceipt);
    for (const identity of [
        { ...owner, accountId: "other" },
        { ...owner, userId: "other" },
    ]) {
        assert.deepEqual(app.completed(identity), []);
        assert.equal(read(identity), undefined);
    }
    assert.equal(read({ ...owner, generation: crypto.randomUUID() }), undefined);
    assert.throws(
        () => parseCloudRequest({ action: "read", id: source.id, archiveVisit: "illegal" }),
        /archive visit/,
    );
});
