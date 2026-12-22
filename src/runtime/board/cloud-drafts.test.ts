import assert from "node:assert/strict";
import { test } from "node:test";
import { failedEdit, readDraft, retainCloudPlacement, writeDraft } from "../../ui/edit/drafts.js";
import type { BoardSession } from "../../ui/session.js";

const work: BoardSession = {
    id: "scoped-key",
    accountScope: "workspace",
    threadId: "same",
    title: "Session",
    cloudManaged: true,
    cloudSource: "work",
    state: "review",
    updatedAt: 10,
    note: "",
    version: 1,
    inputVersion: 1,
    sectionVersion: "visit",
};

test("interrupted cloud saves offer the exact unconfirmed choice only for the same scoped record revision", (t) => {
    const data = new Map<string, string>();
    const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
    Object.defineProperty(globalThis, "sessionStorage", {
        configurable: true,
        value: {
            getItem: (key: string) => data.get(key) ?? null,
            setItem: (key: string, value: string) => data.set(key, value),
            removeItem: (key: string) => data.delete(key),
        },
    });
    t.after(() => {
        if (original) Object.defineProperty(globalThis, "sessionStorage", original);
        else Reflect.deleteProperty(globalThis, "sessionStorage");
    });
    writeDraft(work, "unsaved");
    assert.equal(readDraft({ ...work, sectionVersion: "other" }), "unsaved");
    assert.equal(readDraft({ ...work, cloudSource: "unknown" }), null);
    assert.equal(readDraft({ ...work, accountScope: "another" }), null);
    assert.equal(readDraft({ ...work, id: "other" }), null);
    const old = retainCloudPlacement(work, "deferred", "verify");
    const reopened = { ...work, sectionVersion: "new visit" };
    assert.equal(failedEdit(reopened)?.state, "deferred");
    assert.equal(failedEdit(reopened)?.deferReason, "verify");
    assert.equal(failedEdit({ ...work, cloudSource: "unknown" }), undefined);
    assert.equal(failedEdit({ ...work, id: "other" }), undefined);
    assert.equal(failedEdit({ ...work, accountScope: "another" }), undefined);
    assert.equal(failedEdit({ ...work, version: 2 }), undefined);
    assert.equal(failedEdit({ ...work, inputVersion: 2 }), undefined);
    const saved = retainCloudPlacement(work, "blocked");
    old?.();
    assert.equal(failedEdit(reopened)?.state, "blocked");
    saved?.();
    assert.equal(failedEdit(work), undefined);
    retainCloudPlacement(work, "in_progress");
    failedEdit(work, null);
    assert.equal(failedEdit(work), undefined);
    writeDraft(work, null);
});
