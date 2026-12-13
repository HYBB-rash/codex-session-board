import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { seal } from "./retirement-archive.js";
import { applyPriorities } from "./retirement-commit.js";
import { readJson } from "./retirement-files.js";
import { evidence, oldInstallation } from "./retirement-fixture.js";
import { priorityGuardFile, readPriorityBlocks } from "./retirement-guard.js";
import { priorityPlan } from "./retirement-plan.js";

function ready(sample: ReturnType<typeof oldInstallation>) {
    const { directory, result } = seal({ ...sample, writersStopped: true, draftsExported: true });
    const proof = evidence(sample, result.digest);
    const plan = priorityPlan(result, proof);
    const first = join(sample.priorities, `session.${sample.thread}.1.json`);
    const marker = join(sample.priorities, priorityGuardFile);
    const blocks = () => readPriorityBlocks(readJson(marker), sample.scope, sample.priorityStore);
    const apply = () => applyPriorities(directory, () => proof, plan.token);
    return { directory, result, proof, plan, first, marker, blocks, apply };
}

for (const value of ["high", "medium", "low", null] as const)
    test(`priority ${value} migrates once with a stable readback and independent version`, (t) => {
        const sample = oldInstallation(t);
        sample.priority("todo", sample.id, 2, value);
        const { directory, first, apply, blocks } = ready(sample);
        const { receipt, name } = apply();
        const line = receipt.rows.find((row) => row.decision.thread === sample.thread);
        assert.equal(line?.status, "copied");
        assert.equal(line.legacy?.version, 2);
        assert.deepEqual(readJson(first), { version: 1, value, operation: line.operation });
        assert.deepEqual(readJson(join(directory, name)), receipt);
        assert.deepEqual(apply(), { receipt, name });
        assert.equal(blocks().size, 0);
        assert.equal(
            readdirSync(sample.priorities).filter((file) => file.startsWith("session.")).length,
            1,
        );
        assert.equal(readFileSync(join(sample.cwd, "user-file"), "utf8"), "not committed");
    });

test("a competing target is preserved, blocked independently and cannot be replaced by replay", (t) => {
    const sample = oldInstallation(t);
    const { apply, first, blocks } = ready(sample);
    const row = sample.priority("session", sample.thread, 1, "low");
    const { receipt } = apply();
    assert.equal(
        receipt.rows.find((item) => item.decision.thread === sample.thread)?.status,
        "conflict",
    );
    assert.deepEqual(blocks(), new Set([sample.thread]));
    assert.deepEqual(readJson(first), row);
    assert.deepEqual(apply().receipt, receipt);
});

test("loss of the readback resumes by migration operation without a second version", (t) => {
    const sample = oldInstallation(t);
    const { directory, first, proof, plan, apply, marker } = ready(sample);
    assert.throws(
        () =>
            applyPriorities(
                directory,
                () => {
                    if (existsSync(first)) throw new Error("lost readback");
                    return proof;
                },
                plan.token,
            ),
        /lost readback/,
    );
    assert.ok(!existsSync(marker));
    const row = readJson(first);
    assert.equal(apply().receipt.rows.filter((item) => item.status === "copied").length, 1);
    assert.deepEqual(readJson(first), row);
    assert.ok(!existsSync(join(sample.priorities, `session.${sample.thread}.2.json`)));
});

test("verification runs again after publication and rejects changed access or legacy contents", (t) => {
    const sample = oldInstallation(t);
    const { directory, proof, plan, first, apply, marker } = ready(sample);
    assert.throws(() => applyPriorities(directory, () => proof, "stale"));
    let reads = 0;
    assert.throws(() =>
        applyPriorities(
            directory,
            () => (++reads === 3 ? { ...proof, epoch: "gone" } : proof),
            plan.token,
        ),
    );
    assert.ok(!existsSync(first));
    sample.priority("todo", sample.id, 2, "low");
    assert.throws(apply);
    assert.ok(!existsSync(first));
    unlinkSync(join(sample.priorities, `todo.${sample.id}.2.json`));
    writeFileSync(join(sample.priorities, "identity"), randomUUID());
    assert.throws(apply);
    assert.ok(!existsSync(marker));
});

test("an explicit dual-key choice commits conditionally and lifts only its own block", (t) => {
    const sample = oldInstallation(t);
    sample.priority("session", sample.thread, 1, "low");
    const { result, directory, proof, blocks, apply } = ready(sample);
    const line = apply().receipt.rows.find((row) => row.decision.thread === sample.thread);
    assert.equal(line?.status, "conflict");
    assert.deepEqual(blocks(), new Set([sample.thread]));
    const reviewed = {
        ...proof,
        resolutions: [
            {
                thread: sample.thread,
                legacy: line.legacy?.sha256,
                target: line.previous?.sha256,
                take: "retired",
            },
        ],
    };
    const plan = priorityPlan(result, reviewed);
    const { receipt } = applyPriorities(directory, () => reviewed, plan.token);
    assert.equal(receipt.rows.filter((row) => row.status === "copied").length, 1);
    assert.equal(blocks().size, 0);
    assert.ok(existsSync(join(sample.priorities, `session.${sample.thread}.2.json`)));
});

test("without a source revision the original target is preserved and an absent priority stays absent", (t) => {
    const sample = oldInstallation(t);
    unlinkSync(join(sample.priorities, `todo.${sample.id}.1.json`));
    const { apply, first } = ready(sample);
    const { receipt } = apply();
    assert.equal(receipt.rows.find((row) => row.decision.thread === sample.thread)?.status, "keep");
    assert.ok(!existsSync(first));
    assert.ok(!existsSync(join(sample.priorities, `session.${sample.thread}.2.json`)));
});
