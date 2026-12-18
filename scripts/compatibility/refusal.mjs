import assert from "node:assert/strict";
import { lstatSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { profilesFile } from "./enrollment.mjs";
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

export function proposedPackages({ repair, official, targetFile, access, variants }) {
    if (!repair?.files?.includes(profilesFile)) return [];
    return [
        { file: targetFile, rpm: official.candidate, access: access.candidate },
        ...Object.values(variants ?? {}),
    ].filter((row) => row.access.status === "launcher-blocked");
}

function components(record) {
    return proposedPackages(record)
        .map(({ rpm }) => {
            assert.match(rpm.version, /^\d+\.\d+\.\d+$/);
            return rpm.version;
        })
        .sort();
}

function readRefusal(root, path) {
    const row = json(path);
    assert.equal(row.status, "declined");
    assert.equal(row.releaseReady, false);
    assert.match(row.run, /^\d+-[a-zA-Z0-9]+$/);
    const report = join(root, "runs", row.run, "report.json");
    assert.equal(fileHash(report), row.reportSha256, "missing original refusal identity");
    const original = json(report);
    assert.equal(original.status, "pending");
    const identity = key(root, original);
    assert.equal(identity.path, path);
    for (const name of ["patchSha256", "sourceSha256", "taskId"])
        assert.equal(identity[name], row[name]);
    const versions = components(original);
    if (row.versions) assert.deepEqual(row.versions, versions);
    return versions;
}

export function refusals(root) {
    const tasks = join(root, "tasks");
    const artifacts = new Map();
    const versions = new Map();
    const parent = lstatSync(tasks, { throwIfNoEntry: false });
    if (!parent) return { artifacts, versions };
    assert(parent.isDirectory(), "invalid tasks directory");
    for (const task of readdirSync(tasks, { withFileTypes: true })) {
        if (!/^[a-f0-9]{64}$/.test(task.name)) continue;
        assert(task.isDirectory(), "invalid task directory");
        const dir = join(tasks, task.name);
        for (const name of readdirSync(dir)) {
            if (!name.startsWith("declined-")) continue;
            const path = join(dir, name);
            artifacts.set(name, path);
            for (const version of readRefusal(root, path)) versions.set(version, path);
        }
    }
    return { artifacts, versions };
}

function refusal(root, report) {
    const { artifacts, versions } = refusals(root);
    const patch = artifacts.get(basename(key(root, report).path));
    return (
        patch ??
        components(report)
            .map((version) => versions.get(version))
            .find(Boolean)
    );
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
            versions: components(report),
            releaseReady: false,
            run: basename(dir),
            reportSha256: expected,
            at: new Date().toISOString(),
        });
    readRefusal(root, path);
    const decision = json(path);
    assert.equal(decision.status, "declined");
    assert.equal(decision.releaseReady, false);
    assert.equal(decision.taskId, taskId);
    assert.equal(decision.patchSha256, patchSha256);
    assert.equal(decision.sourceSha256, sourceSha256);
    return { ...decision, path };
}
