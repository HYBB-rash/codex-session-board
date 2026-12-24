import assert from "node:assert/strict";
import { test } from "node:test";
import { readDraft, reasonDraft, retainCloudReason, writeDraft } from "../../ui/edit/drafts.js";
import type { BoardSession } from "../../ui/session.js";

const work: BoardSession = {
    id: "scoped-key",
    accountScope: "workspace",
    threadId: "same",
    title: "Session",
    cloudManaged: true,
    cloudSource: "work",
    state: "deferred",
    updatedAt: 10,
    note: "",
    version: 1,
    inputVersion: 1,
    sectionVersion: "visit",
};

test("interrupted Work reason saves restore only typed text at the original deferral revision", (t) => {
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
    const old = retainCloudReason(work, "verify");
    const reopened = { ...work, sectionVersion: "new visit" };
    assert.equal(reasonDraft(reopened), "verify");
    assert.equal(reasonDraft({ ...work, state: "review" }), undefined);
    assert.equal(reasonDraft({ ...work, cloudSource: "unknown" }), undefined);
    assert.equal(reasonDraft({ ...work, id: "other" }), undefined);
    assert.equal(reasonDraft({ ...work, accountScope: "another" }), undefined);
    assert.equal(reasonDraft({ ...work, version: 2 }), undefined);
    assert.equal(reasonDraft({ ...work, inputVersion: 2 }), undefined);
    const saved = retainCloudReason(work, "");
    old?.();
    assert.equal(reasonDraft(reopened), "");
    saved?.();
    assert.equal(reasonDraft(work), undefined);
    retainCloudReason(work, "discard");
    reasonDraft(work, null);
    assert.equal(reasonDraft(work), undefined);
    assert.equal(readDraft(work), "unsaved");
    writeDraft(work, null);
});
