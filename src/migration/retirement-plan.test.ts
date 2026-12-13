import assert from "node:assert/strict";
import { test } from "node:test";
import { isUuid } from "../extensions/desktop/identity.js";
import { seal } from "./retirement-archive.js";
import { evidence, oldInstallation } from "./retirement-fixture.js";
import { priorityPlan } from "./retirement-plan.js";

test("conflicting priority journals require an explicit selection bound to both separate revisions", (t) => {
    const sample = oldInstallation(t);
    sample.priority("todo", sample.id, 2, null);
    sample.priority("session", sample.thread, 1, "low");
    const { result } = seal({ ...sample, writersStopped: true, draftsExported: true });
    const proof = evidence(sample, result.digest);
    const plan = priorityPlan(result, proof);
    assert.equal(plan.token, priorityPlan(result, proof).token);
    const line = plan.changes.find((change) => change.decision.thread === sample.thread);
    assert.equal(line?.action, "conflict");
    assert.equal(line.previous?.value, "low");
    assert.equal(line.legacy?.value, null);
    assert.ok(isUuid(line.operation));
    const choice = {
        thread: sample.thread,
        target: line.previous.sha256,
        legacy: line.legacy.sha256,
    };
    const selected = (change: object) =>
        priorityPlan(result, { ...proof, resolutions: [{ ...choice, ...change }] }).changes.find(
            (item) => item.decision.thread === sample.thread,
        );
    assert.equal(selected({ take: "session" })?.action, "keep");
    assert.equal(selected({ take: "retired" })?.action, "copy");
    assert.equal(selected({ take: "retired", target: "old" })?.action, "conflict");
    assert.notEqual(selected({ take: "session" })?.operation, line.operation);
});

test("equal priorities preserve the destination and an unresolved dispatch does not authorize a copy", (t) => {
    const sample = oldInstallation(t);
    sample.priority("session", sample.thread, 1, "high");
    const { result } = seal({ ...sample, writersStopped: true, draftsExported: true });
    const proof = evidence(sample, result.digest);
    const confirmed = priorityPlan(result, proof);
    assert.equal(confirmed.changes.filter((row) => row.action === "equal").length, 1);
    const missing = priorityPlan(result, { ...proof, threads: [] });
    assert.equal(
        missing.changes.find((row) => row.decision.thread === sample.thread)?.action,
        "pending",
    );
    assert.notEqual(confirmed.token, missing.token);
});
