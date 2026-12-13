import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { attachment, oldInstallation } from "./retirement-fixture.js";

test("0.9.26 sample separates pending sends, tombstones, priority versions and user files", (t) => {
    const { todos, id, deleted, priorities, thread, cwd, blob, priority, preparing } =
        oldInstallation(t);
    const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
    const phase = (todo: string, index: number) => read(join(todos, `${todo}.${index}.json`)).phase;
    assert.deepEqual(
        [1, 2, 3, 4, 5, 6].map((n) => phase(id, n).kind),
        ["draft", "preparing", "sending", "checking", "placing", "complete"],
    );
    assert.equal(phase(id, 6).threadId, thread);
    assert.equal(phase(id, 3).messageId, phase(id, 6).messageId);
    assert.equal(phase(deleted, 3).kind, "retry");
    assert.deepEqual(phase(deleted, 4), { kind: "complete", deleted: true, threadId: "" });
    assert.equal(phase(preparing, 2).kind, "preparing");
    assert.deepEqual(readFileSync(join(todos, blob)), attachment);
    assert.equal(readFileSync(join(cwd, "user-file"), "utf8"), "not committed");
    priority("todo", id, 2, null);
    priority("session", thread, 1, "medium");
    assert.equal(read(join(priorities, `todo.${id}.2.json`)).value, null);
    assert.equal(read(join(priorities, `session.${thread}.1.json`)).value, "medium");
    assert.equal(readdirSync(priorities).length, 4);
});
