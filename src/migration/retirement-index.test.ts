import assert from "node:assert/strict";
import { unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { hash } from "./retirement-files.js";
import { oldInstallation, save } from "./retirement-fixture.js";
import { indexInstallation } from "./retirement-index.js";

test("the retention index ties every dispatch to its host journal, attachment and checkout", (t) => {
    const sample = oldInstallation(t);
    const { accounts } = indexInstallation(sample);
    assert.equal(accounts.length, 1);
    const scope = accounts[0];
    assert.ok(scope);
    assert.deepEqual(scope.problems, []);
    assert.equal(scope.stores.todos, sample.store);
    assert.equal(scope.stores.tasks, sample.taskStore);
    assert.equal(scope.stores.priorities, sample.priorityStore);
    assert.equal(scope.records.length, 12);
    assert.equal(scope.tasks[0]?.thread, sample.thread);
    assert.equal(scope.priorities[0]?.value, "high");
    const row = scope.records.at(-1);
    assert.equal(row?.dispatch?.messageId, sample.messageId);
    assert.equal(row?.dispatch?.turnId, sample.turnId);
    assert.deepEqual(row?.worktreeCheckout, sample.handoff.worktreeCheckout);
    assert.equal(row?.attachments[0], `enhancer-todos-v1-${sample.scope}/${sample.blob}`);
    assert.equal(scope.records.filter(({ phase }) => phase === "deleted").length, 1);
});

test("missing revisions, undecodable rows and unattached or damaged bytes remain visible", (t) => {
    const sample = oldInstallation(t);
    const path = join(sample.todos, sample.blob);
    const extra = `blob-${hash("orphan")}-extra`;
    writeFileSync(join(sample.todos, extra), "orphan");
    unlinkSync(join(sample.todos, `${sample.id}.2.json`));
    save(join(sample.priorities, `todo.${sample.id}.2.json`), { version: 2, value: "urgent" });
    let scope = indexInstallation(sample).accounts[0];
    assert.ok(scope?.problems.some((file) => file.endsWith(`${sample.id}.3.json`)));
    assert.ok(scope?.problems.some((file) => file.endsWith(`todo.${sample.id}.2.json`)));
    assert.ok(scope?.orphanBlobs.some((file) => file.endsWith(extra)));
    writeFileSync(path, "123456");
    scope = indexInstallation(sample).accounts[0];
    assert.ok(scope?.problems.some((file) => file.endsWith(sample.blob)));
    unlinkSync(path);
    assert.ok(
        indexInstallation(sample).accounts[0]?.problems.some((file) =>
            file.endsWith(`${sample.id}.6.json`),
        ),
    );
});

test("the task archive checks both legacy revisions and isolated schema 2 execution rows", (t) => {
    const sample = oldInstallation(t);
    const file = join(sample.tasks, `${sample.thread}.2.json`);
    const row = {
        schemaVersion: 2,
        session: { version: 2 },
        operation: crypto.randomUUID(),
        confirmedAt: 123,
    };
    save(file, row);
    assert.deepEqual(
        indexInstallation(sample).accounts[0]?.tasks.map(({ version }) => version),
        [1, 2],
    );
    save(file, { ...row, schemaVersion: 3, record: { version: 2 } });
    assert.ok(
        indexInstallation(sample).accounts[0]?.problems.some((name) =>
            name.endsWith(`${sample.thread}.2.json`),
        ),
    );
});
