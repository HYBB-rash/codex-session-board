import assert from "node:assert/strict";
import { test } from "node:test";
import { runtimeIssue } from "../../i18n/wire/runtime.js";
import { createWindowWatches } from "./file-watches.js";

test("a late release can only settle its own window, host and watch ID", () => {
    const first = createWindowWatches();
    const second = createWindowWatches();
    const id = crypto.randomUUID();
    const replacement = crypto.randomUUID();
    const next = crypto.randomUUID();
    assert.throws(() => first("local", "unowned", "register"), { message: runtimeIssue.owner });
    assert.throws(() => first("local", id, "unknown"), { message: runtimeIssue.watch });
    assert.deepEqual(first("local", id, "register"), []);
    assert.deepEqual(first("local", replacement, "register"), [id]);
    assert.deepEqual(second("local", id, "register"), []);
    assert.deepEqual(first("remote-ssh:peer", id, "register"), []);
    assert.deepEqual(first("local", next, "register"), [id, replacement]);
    first("local", id, "released");
    first("local", replacement, "released");
    assert.deepEqual(first("local", next, "register"), []);
    assert.deepEqual(first("local", crypto.randomUUID(), "register"), [next]);
    assert.deepEqual(first("remote-ssh:peer", next, "register"), [id]);
    assert.deepEqual(second("local", next, "register"), [id]);
});
