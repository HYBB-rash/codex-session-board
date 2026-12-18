import assert from "node:assert/strict";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fingerprints } from "./adapter-fingerprint.mjs";
import { profilesFile } from "./enrollment.mjs";
import { json, privateDirectory, publish, verifyEvidence } from "./evidence.mjs";
import { inLedger } from "./lock.mjs";
import { fileHash } from "./official.mjs";

import { sha256 } from "./workspace.mjs";

export function adapterEdits(patch) {
    const edits = [];
    for (const section of patch.toString("utf8").split(/(?=^diff --git )/m)) {
        const path = /^diff --git a\/(\S+) b\/\1$/m.exec(section)?.[1];
        assert(path, "unknown patch section");
        if (path === profilesFile) continue;
        edits.push(...fingerprints(path, section));
    }
    return edits;
}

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
    let edits = [];
    if (original.artifacts["repair.patch"]) {
        const patch = readFileSync(join(dirname(report), "repair.patch"));
        assert.equal(sha256(patch), identity.patchSha256);
        edits = adapterEdits(patch);
    }
    const versions = components(original);
    if (row.versions) assert.deepEqual(row.versions, versions);
    return { versions, edits };
}

function decisions(dir) {
    const files = new Set(readdirSync(dir).filter((name) => name.startsWith("declined-")));
    for (const name of files) {
        const pending = /^(declined-[a-f0-9]{64}\.json)\.[0-9a-f-]{36}\.tmp$/.exec(name);
        if (!pending) continue;
        assert(
            files.has(pending[1]),
            `incomplete refusal: ${join(dir, name)}; repeat decline with the pinned report`,
        );
        files.delete(name);
    }
    return files;
}

export function refusals(root) {
    const tasks = join(root, "tasks");
    const artifacts = new Map();
    const versions = new Map();
    const edits = new Map();
    const parent = lstatSync(tasks, { throwIfNoEntry: false });
    if (!parent) return { artifacts, versions, edits };
    assert(parent.isDirectory(), "invalid tasks directory");
    for (const task of readdirSync(tasks, { withFileTypes: true })) {
        if (!/^[a-f0-9]{64}$/.test(task.name)) continue;
        assert(task.isDirectory(), "invalid task directory");
        const dir = join(tasks, task.name);
        for (const name of decisions(dir)) {
            const path = join(dir, name);
            artifacts.set(name, path);
            const components = readRefusal(root, path);
            for (const version of components.versions) versions.set(version, path);
            for (const edit of components.edits) edits.set(edit, path);
        }
    }
    return { artifacts, versions, edits };
}

function declinedChange(root, report, { artifacts, edits }) {
    const patch = artifacts.get(basename(key(root, report).path));
    return patch ?? report.repair?.adapterEdits?.map((id) => edits.get(id)).find(Boolean);
}

export function requireDistinctChange(root, report, ledger) {
    if (!report.repair && !report.preparation) return;
    const path = declinedChange(root, report, ledger);
    assert(!path, `proposal declined in linked state: ${path}; review a different repair`);
}

function refusal(root, report) {
    const ledger = refusals(root);
    return (
        declinedChange(root, report, ledger) ??
        components(report)
            .map((version) => ledger.versions.get(version))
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
    return inLedger(root, () => declineLocked(root, dir, expected));
}

function declineLocked(root, dir, expected) {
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
