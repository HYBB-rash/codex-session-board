import assert from "node:assert/strict";
import { lstatSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { json, privateDirectory, publish, verifyEvidence } from "./evidence.mjs";
import { fileHash } from "./official.mjs";

function key(root, { taskId, repair, preparation }) {
    assert.notEqual(Boolean(repair), Boolean(preparation));
    const { patchSha256, sourceSha256 } = repair ?? preparation;
    assert.match(taskId, /^[a-f0-9]{64}$/);
    assert.equal((repair ?? preparation).taskId, taskId);
    const id = repair ? patchSha256 : sourceSha256;
    assert.match(id, /^[a-f0-9]{64}$/);
    const path = join(root, "tasks", taskId, `declined-${id}.json`);
    return { path, taskId, patchSha256, sourceSha256 };
}

function refusal(root, report) {
    const tasks = join(root, "tasks");
    const name = basename(key(root, report).path);
    const parent = lstatSync(tasks, { throwIfNoEntry: false });
    if (!parent) return;
    assert(parent.isDirectory(), "invalid tasks directory");
    for (const entry of readdirSync(tasks, { withFileTypes: true })) {
        if (!/^[a-f0-9]{64}$/.test(entry.name)) continue;
        assert(entry.isDirectory(), "invalid task directory");
        const path = join(tasks, entry.name, name);
        if (lstatSync(path, { throwIfNoEntry: false })) return path;
    }
}

export function isDeclined(root, report) {
    return !!refusal(root, report);
}

export function requireNotDeclined(root, report) {
    const path = refusal(root, report);
    assert(!path, `proposal declined: ${path}; review a different repair`);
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
    const { path, taskId, patchSha256, sourceSha256 } = key(root, report);
    privateDirectory(root);
    privateDirectory(dirname(path));
    if (!lstatSync(path, { throwIfNoEntry: false }))
        publish(path, {
            status: "declined",
            taskId,
            patchSha256,
            sourceSha256,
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
    assert.equal(decision.sourceSha256, sourceSha256);
    return { ...decision, path };
}
