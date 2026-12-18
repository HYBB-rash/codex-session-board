import assert from "node:assert/strict";
import { lstatSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { json, privateDirectory, publish, verifyEvidence } from "./evidence.mjs";
import { fileHash } from "./official.mjs";

function key(root, { taskId, repair }) {
    const { patchSha256 } = repair;
    assert.match(taskId, /^[a-f0-9]{64}$/);
    assert.equal(repair.taskId, taskId);
    assert.match(patchSha256, /^[a-f0-9]{64}$/);
    const path = join(root, "tasks", taskId, `declined-${patchSha256}.json`);
    return { path, taskId, patchSha256 };
}

export function isDeclined(root, report) {
    return !!lstatSync(key(root, report).path, { throwIfNoEntry: false });
}

export function requireNotDeclined(root, report) {
    const { path } = key(root, report);
    assert(!isDeclined(root, report), `proposal declined: ${path}; review a different repair`);
}

export function decline(dir, expected) {
    assert.match(expected, /^[a-f0-9]{64}$/);
    assert.equal(basename(dirname(dir)), "runs");
    assert.match(basename(dir), /^\d+-[a-zA-Z0-9]+$/);
    const root = dirname(dirname(dir));
    const file = join(dir, "report.json");
    assert.equal(fileHash(file), expected, "unexpected report SHA-256");
    const report = verifyEvidence(dir);
    assert.equal(report.status, "pending", "only pending proposals can be declined");
    assert.equal(fileHash(file), expected, "report changed during refusal");
    const { path, taskId, patchSha256 } = key(root, report);
    privateDirectory(root);
    privateDirectory(dirname(path));
    if (!lstatSync(path, { throwIfNoEntry: false }))
        publish(path, {
            status: "declined",
            taskId,
            patchSha256,
            releaseReady: false,
            run: basename(dir),
            reportSha256: expected,
            at: new Date().toISOString(),
        });
    const decision = json(path);
    assert.equal(decision.status, "declined");
    assert.equal(decision.releaseReady, false);
    assert.equal(decision.taskId, taskId);
    assert.equal(decision.patchSha256, patchSha256);
    return { ...decision, path };
}
