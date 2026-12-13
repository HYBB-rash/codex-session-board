import assert from "node:assert/strict";
import { linkSync, readdirSync, symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { boardHints, inventory, parsePlan } from "./retirement-files.js";
import { oldInstallation } from "./retirement-fixture.js";
import { readPriorityBlocks } from "./retirement-guard.js";

test("inventory lists all account scopes and offline clients without touching user files", (t) => {
    const sample = oldInstallation(t);
    const plan = parsePlan({ ...sample, disconnected: ["remote-ssh-lab"] });
    const before = readdirSync(sample.root, { recursive: true });
    const { journals, members } = inventory(plan);
    assert.equal(journals.length, 3);
    assert.ok(members.every((m) => !/auth|user-file/.test(m.path)));
    const board = boardHints(plan);
    assert.deepEqual(board.disconnected, ["remote-ssh-lab"]);
    assert.deepEqual(board.scopes, [sample.scope]);
    assert.deepEqual(board.retiredPreferences, [sample.scope]);
    assert.ok(board.hints.some((hint) => hint.thread === sample.thread && hint.id === sample.id));
    assert.ok(board.hints.some((hint) => hint.status === "starting"));
    assert.deepEqual(board.problems, []);
    assert.deepEqual(readdirSync(sample.root, { recursive: true }), before);
});

test("inventory rejects path escapes, mixed output and linked source files", (t) => {
    const sample = oldInstallation(t);
    assert.throws(() => parsePlan({ ...sample, home: `${sample.home}/..` }));
    assert.throws(() => parsePlan({ ...sample, archive: sample.board }));
    assert.throws(() => parsePlan({ ...sample, hostId: "remote-control:peer" }));
    const alias = join(sample.root, "linked-home");
    symlinkSync(sample.home, alias, "dir");
    assert.throws(() => inventory({ ...sample, home: alias }));
    const victim = join(sample.home, "auth.json");
    const link = join(sample.todos, "bad");
    symlinkSync(victim, link);
    assert.throws(() => inventory(sample));
    unlinkSync(link);
    linkSync(victim, link);
    assert.throws(() => inventory(sample));
});

test("a migration block is limited to the verified scope, priority journal and affected session", (t) => {
    const { scope, priorityStore, thread, store } = oldInstallation(t);
    const marker = {
        schema: 1,
        scope,
        storeId: priorityStore,
        digest: "b".repeat(64),
        blocked: [thread],
    };
    assert.deepEqual(readPriorityBlocks(marker, scope, priorityStore), new Set([thread]));
    assert.throws(() => readPriorityBlocks(marker, scope, store));
    assert.throws(() => readPriorityBlocks(marker, "a".repeat(64), priorityStore));
    assert.throws(() => readPriorityBlocks({ ...marker, blocked: ["bad"] }, scope, priorityStore));
});
