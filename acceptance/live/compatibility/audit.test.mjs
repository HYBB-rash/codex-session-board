import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { audit } from "../../../scripts/compatibility/audit.mjs";
import { verifyEvidence } from "../../../scripts/compatibility/evidence.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";

test("a record can never attest to itself or silently change its evidence", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "audit-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const summary = "blocked\n";
    const record = {
        schemaVersion: 3,
        summarySha256: sha256(summary),
        status: "blocked",
        releaseReady: false,
        artifacts: { "candidate.tar.gz": sha256("package") },
    };
    const bytes = JSON.stringify(record);
    writeFileSync(join(dir, "candidate.tar.gz"), "package");
    writeFileSync(join(dir, "summary.md"), `${summary}\n报告 SHA-256：${sha256(bytes)}\n`);
    writeFileSync(join(dir, "report.json"), bytes);
    assert.deepEqual(verifyEvidence(dir), record);
    assert.throws(() => audit(process.cwd(), dir, sha256(bytes)), /not a completed qualification/);
    writeFileSync(join(dir, "report.json"), JSON.stringify({ ...record, status: "pending" }));
    assert.throws(() => audit(process.cwd(), dir, sha256(bytes)), /unexpected report SHA-256/);
    writeFileSync(join(dir, "candidate.tar.gz"), "substituted");
    assert.throws(() => verifyEvidence(dir), /evidence or artifact changed/);
    rmSync(join(dir, "candidate.tar.gz"));
    assert.throws(() => verifyEvidence(dir), /evidence or artifact changed/);
});
