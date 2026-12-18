import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { begin, verifyEvidence } from "../../../scripts/compatibility/evidence.mjs";
import {
    adapterEdits,
    decline,
    requireNotDeclined,
} from "../../../scripts/compatibility/refusal.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";

function pending(root, patch, task = "task") {
    const run = begin(root);
    const taskId = sha256(task);
    run.record.taskId = taskId;
    run.record.repair = { taskId, patchSha256: sha256(patch), files: [] };
    run.record.candidate = { path: "fixture", sha256: sha256("archive") };
    run.step("mock", () => {});
    run.finish("pending");
    const bytes = readFileSync(join(run.dir, "report.json"));
    return { run, report: verifyEvidence(run.dir), hash: sha256(bytes), bytes };
}

test("refusal is idempotent, blocks an identical proposal and never mutates the original candidate", (t) => {
    const root = mkdtempSync(join(tmpdir(), "decline-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const { run, hash, report, bytes } = pending(root, "old");
    requireNotDeclined(root, report);
    assert.throws(() => decline(run.dir, "f".repeat(64)), /SHA-256/);
    requireNotDeclined(root, report);
    const result = decline(run.dir, hash);
    assert.equal(result.status, "declined");
    assert.equal(result.releaseReady, false);
    assert.deepEqual(decline(run.dir, hash), result);
    assert.deepEqual(readFileSync(join(run.dir, "report.json")), bytes);
    assert.deepEqual(verifyEvidence(run.dir), report);
    assert.throws(() => requireNotDeclined(root, report), /declined/);
    const duplicate = pending(root, "old");
    assert.throws(() => requireNotDeclined(root, duplicate.report), /declined/);
    const rebuilt = pending(root, "old", "changed controller");
    assert.throws(() => requireNotDeclined(root, rebuilt.report), /declined/);
    requireNotDeclined(root, pending(root, "new").report);
    requireNotDeclined(root, pending(root, "new", "changed controller").report);
    writeFileSync(result.path, "{}");
    assert.throws(() => requireNotDeclined(root, report));
});

test("a compatible record cannot be declined as a proposal", (t) => {
    const root = mkdtempSync(join(tmpdir(), "decline-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const run = begin(root);
    run.step("rpm-verification", () => {});
    run.step("build-digests", () => {});
    run.step("desktop-handoff", () => {});
    const admitted = { status: "admitted" };
    const pass = {
        status: "pass",
        state: { rows: ["ChatGPT Work", "Codex", "Enhancer"], mode: "work", commands: true },
    };
    Object.assign(run.record, {
        controller: "a".repeat(40),
        mainAtStart: "a".repeat(40),
        access: { candidate: admitted, installed: admitted },
        selection: { entry: "test" },
        published: admitted,
        windows: {
            "before-candidate": pass,
            "published-candidate": pass,
            "selected-candidate": pass,
        },
    });
    run.finish("compatible");
    const hash = sha256(readFileSync(join(run.dir, "report.json")));
    assert.throws(() => decline(run.dir, hash), /pending/);
});

test("a rejected RPM cannot silently return via a regenerated or composite patch", (t) => {
    const state = mkdtempSync(join(tmpdir(), "veto-"));
    t.after(() => rmSync(state, { recursive: true, force: true }));
    const b = "26.1.10",
        c = "26.1.11";
    function bundle(rows, seed) {
        const run = begin(state);
        const taskId = sha256(seed);
        const access = { status: "launcher-blocked" };
        const [version, ...older] = rows;
        Object.assign(run.record, {
            taskId,
            official: { reference: { version: "26.1.1" }, candidate: { version } },
            access: { candidate: access, installed: { status: "not-installed" } },
            variants: Object.fromEntries(
                older.map((version) => [version, { rpm: { version }, access }]),
            ),
            repair: {
                files: ["src/extensions/desktop/fedora-profiles.ts"],
                taskId,
                patchSha256: sha256(`patch${seed}`),
            },
            candidate: { path: "fixture", sha256: sha256(seed) },
        });
        run.step("mock", () => {});
        run.finish("pending");
        return {
            dir: run.dir,
            record: run.record,
            hash: sha256(readFileSync(join(run.dir, "report.json"))),
        };
    }
    const single = bundle([b], "single");
    const mixed = bundle([c, b], "together");
    requireNotDeclined(state, mixed.record);
    assert.deepEqual(decline(single.dir, single.hash).versions, [b]);
    for (const record of [mixed.record, bundle([b], "replayed").record])
        assert.throws(() => requireNotDeclined(state, record), /declined/);
    requireNotDeclined(state, bundle([c], "unrelated").record);
    const other = mkdtempSync(join(tmpdir(), "other-state-"));
    t.after(() => rmSync(other, { recursive: true, force: true }));
    requireNotDeclined(other, mixed.record);
    assert.deepEqual(decline(mixed.dir, mixed.hash).versions, [b, c]);
    assert.throws(() => requireNotDeclined(state, bundle([c], "next").record), /declined/);
});

test("another Git abbreviation, moved hunk or additional RPM cannot resurrect refused adapter code", () => {
    const change = (id, n = 1, value = "next") =>
        "diff --git a/src/adapter.ts b/src/adapter.ts\n" +
        `index ${id}..${id} 100644\n--- a/src/adapter.ts\n+++ b/src/adapter.ts\n@@ -${n} +${n} @@\n-old\n+${value}\n`;
    const profile = "src/extensions/desktop/fedora-profiles.ts";
    const extra = change("aa").replaceAll("src/adapter.ts", profile);
    const edits = adapterEdits(change("aaaaaaa"));
    assert.equal(edits.length, 1);
    assert.deepEqual(adapterEdits(extra + change("a".repeat(40), 9)), edits);
    assert.notDeepEqual(adapterEdits(change("aa", 9, "other")), edits);
    assert.notDeepEqual(adapterEdits(change("aa").replaceAll("adapter", "different")), edits);
});

test("an interrupted decline requires explicit recovery; verified re-decline supersedes but preserves its staging bytes", (t) => {
    const root = mkdtempSync(join(tmpdir(), "interrupted-veto-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const { run, hash, report } = pending(root, "rejected");
    const { path } = decline(run.dir, hash);
    const temp = `${path}.00000000-1111-4000-a000-123456789abc.tmp`;
    writeFileSync(temp, "{");
    rmSync(path);
    assert.throws(
        () => requireNotDeclined(root, pending(root, "other").report),
        /incomplete refusal/,
    );
    decline(run.dir, hash);
    assert.equal(readFileSync(temp, "utf8"), "{");
    assert.throws(() => requireNotDeclined(root, report), /declined/);
    requireNotDeclined(root, pending(root, "other").report);
});
