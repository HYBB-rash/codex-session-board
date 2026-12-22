import assert from "node:assert/strict";
import { test } from "node:test";
import { observeProductMode, readProductMode, selectMode } from "./product-mode.js";

for (const native of ["work", "codex"] as const) {
    const other = native === "work" ? "codex" : "work";
    test(`${native} keeps its native selection under the Enhancer sidebar until a confirmed change`, () => {
        const initial = observeProductMode(undefined, native);
        const selected = selectMode(initial, "enhancer", true);
        assert.deepEqual(selected, { native, enhancer: true });
        assert.equal(selectMode(initial, "enhancer", false), initial);
        assert.equal(selectMode(selected, native, false), selected);
        assert.equal(selectMode(selected, "enhancer", true), selected);
        assert.equal(observeProductMode(selected, native), selected);
        assert.equal(selectMode(selected, other, true), selected);
        assert.deepEqual(selectMode(selected, native, true), initial);
        const confirmed = { native: other, enhancer: false };
        const draft = observeProductMode(selected, other, false);
        assert.deepEqual(draft, { native: other, enhancer: true });
        assert.equal(observeProductMode(draft, other), draft);
        assert.deepEqual(selectMode(draft, other, true), confirmed);
        assert.deepEqual(observeProductMode(selected, other), confirmed);
        assert.deepEqual(observeProductMode(initial, other), confirmed);
    });
}

test("a command number, presentation label or session source cannot select a product mode", () => {
    for (const value of ["work", "codex"] as const) assert.equal(readProductMode(value), value);
    for (const value of ["switchToMode3", "ChatGPT", "ChatGPT Work", "tpp", "enhancer", null, 3])
        assert.equal(readProductMode(value), undefined);
});
