import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseStickyPrompt, stickyPrompt } from "../../ui/shared/card/sticky-prompts.js";

test("only a new deferral chooses a fresh reminder, even without browser storage", (t) => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        get() {
            throw new Error("Storage disabled");
        },
    });
    t.after(() => {
        if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
        else Reflect.deleteProperty(globalThis, "localStorage");
    });
    const card = { accountScope: "owner", hostId: "ssh", id: "same" };
    const first = stickyPrompt(card);
    chooseStickyPrompt(card);
    const selected = stickyPrompt(card);
    assert.ok(selected.trim());
    assert.notEqual(selected, first);
    const edited = { ...card, version: 3, note: "saved", accessId: "new" };
    assert.equal(stickyPrompt(edited), selected);
    const recent = new Set([selected]);
    for (const id of ["two", "three", "four", "five", "six"]) {
        const next = { ...card, id };
        chooseStickyPrompt(next);
        recent.add(stickyPrompt(next));
    }
    assert.equal(recent.size, 6);
    assert.equal(stickyPrompt(card), selected);
    chooseStickyPrompt(card);
    assert.notEqual(stickyPrompt(card), selected);
});
