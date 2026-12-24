import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionPreferenceKey } from "../../ui/session.js";
import { createStickyPalette } from "../../ui/shared/card/sticky-color.js";

test("local session preference identity survives an edit and reconnect but separates authorities", () => {
    const card = {
        accountScope: "alice",
        hostId: "local",
        id: "a",
        source: "desktop",
        threadId: "thread",
        accessId: "first",
        deferReason: "old",
    };
    const next = { ...card, accessId: "second", deferReason: "new" };
    assert.equal(sessionPreferenceKey(card), sessionPreferenceKey(next));
    for (const change of [
        { accountScope: "bob" },
        { hostId: "ssh" },
        { cloudSource: "work" as const },
        { source: "cloud" },
        { threadId: "other" },
        { id: "other" },
    ]) {
        assert.notEqual(sessionPreferenceKey(card), sessionPreferenceKey({ ...card, ...change }));
    }
});

test("six colliding sticky notes stay distinct when scrolled, filtered and reordered", () => {
    const keys = ["a", "g", "m", "s", "y", "1"];
    const assign = createStickyPalette();
    const initial = assign(keys);
    assert.equal(new Set(initial.values()).size, 6);
    assert.deepEqual(assign(keys.toReversed()), initial);
    const overlap = keys.slice(1);
    const shifted = assign(["new", ...overlap]);
    assert.equal(new Set(shifted.values()).size, 6);
    for (const key of overlap) assert.equal(shifted.get(key), initial.get(key));
    assign([]);
    assert.deepEqual(assign(keys.toReversed()), initial);
    assert.deepEqual(createStickyPalette()(keys), initial);
});

test("a tall column spaces repeated tones apart and releases those outside the viewport", () => {
    const keys = Array.from({ length: 16 }, (_, i) => String(i));
    const assign = createStickyPalette();
    const tall = assign(keys);
    for (let offset = 0; offset <= keys.length - 6; offset++) {
        const visible = keys.slice(offset, offset + 6);
        assert.equal(new Set(visible.map((key) => tall.get(key))).size, 6);
    }
    const fewer = assign(["0", "6", "12"]);
    assert.equal(fewer.size, 3);
    assert.equal(new Set(fewer.values()).size, 3);
});

test("reopening retains local tones and protects a lifted note over other visible cards", () => {
    const memory = new Map();
    const keys = ["a", "g", "m", "s", "y", "1"];
    const initial = createStickyPalette(memory)(keys);
    const assign = createStickyPalette(memory);
    assert.deepEqual(assign(keys.toReversed()), initial);
    const pinned = assign(keys, { key: "1", tone: 1 });
    assert.equal(pinned.get("1"), 1);
    assert.equal(new Set(pinned.values()).size, 6);
    for (let i = 0; i < 300; i++) assign([String(i)]);
    assert.equal(memory.size, 256);
});
