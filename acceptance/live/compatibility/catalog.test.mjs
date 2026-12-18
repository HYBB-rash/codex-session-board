import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
    catalog,
    collect,
    groupPackages,
    requested,
    verifyCatalog,
} from "../../../scripts/compatibility/catalog.mjs";
import { begin } from "../../../scripts/compatibility/evidence.mjs";
import { fileHash } from "../../../scripts/compatibility/official.mjs";
import { decline } from "../../../scripts/compatibility/refusal.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";

const rpm = (version) => ({ version, rpmSha256: sha256(version) });
function setup(t) {
    const root = mkdtempSync(join(tmpdir(), "intents-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const caller = begin(root);
    Object.assign(caller.record, {
        official: { reference: rpm("26.1.1"), candidate: rpm("26.1.10") },
    });
    return caller;
}
function previous(root, version, main = true) {
    const run = begin(root);
    const controller = "d".repeat(40),
        taskId = sha256(version);
    Object.assign(run.record, {
        controller,
        baseline: controller,
        mainAtStart: main ? controller : null,
        historical: false,
        access: {
            candidate: { status: "launcher-blocked" },
            installed: { status: "not-installed" },
        },
        official: { reference: rpm("26.1.1"), candidate: rpm(version) },
        targetFile: join(root, "missing.rpm"),
        taskId,
        repair: {
            files: ["src/extensions/desktop/fedora-profiles.ts"],
            taskId,
            patchSha256: taskId,
        },
        candidate: { path: "fixture", sha256: sha256("archive") },
    });
    run.step("fixture", () => {});
    run.finish("pending");
    return { dir: run.dir, sha256: fileHash(join(run.dir, "report.json")) };
}

test("fresh collection keeps only older pending intentions and rechecks their original bytes and refusals", (t) => {
    const { root, record } = setup(t);
    previous(root, "26.1.2", false);
    previous(root, "26.1.11");
    previous(root, "26.1.10");
    const b = previous(root, "26.1.9");
    record.collection = collect(root, record, {});
    assert.deepEqual(record.collection.proposals, [{ ...b, kind: "retained" }]);
    assert.throws(() => catalog(root, record), /missing.rpm/);
    decline(b.dir, b.sha256);
    assert.deepEqual(collect(root, record, {}), { files: [], proposals: [] });
    assert.throws(() => catalog(root, record), /declined/);
});

test("independent proposals are hints, never executable patches, stale passes or implicit trust", (t) => {
    const { root, record } = setup(t);
    const other = setup(t);
    const b = previous(other.root, "26.1.4");
    assert.throws(() => requested({ "from-proposal": [b.dir] }), /SHA256/);
    record.collection = collect(root, record, { "from-proposal": [`${b.sha256}:${b.dir}`] });
    assert.deepEqual(record.collection.proposals, [{ ...b, kind: "explicit" }]);
    assert.throws(() => catalog(root, record), /missing.rpm/);
    writeFileSync(join(b.dir, "repair.patch"), "later edit");
    assert.throws(() => catalog(root, record), /artifact changed/);
});
test("a newly pending registration invalidates an overlapping candidate that omitted it", (t) => {
    const { root, record } = setup(t);
    record.collection = collect(root, record, {});
    Object.assign(record, { ...catalog(root, record), status: "pending" });
    verifyCatalog(root, record);
    previous(root, "26.1.9");
    assert.throws(() => verifyCatalog(root, record), /new pending registration/);
});

test("deduplicate identical bytes, never replace a target or downgrade a physical host", () => {
    const b = { rpm: rpm("26.1.9"), file: "B", origin: "verified-b" };
    const c = { rpm: rpm("26.1.10"), file: "C", origin: "verified-c" };
    const inputs = groupPackages(c.rpm.version, [c, b, b]);
    assert.deepEqual(
        inputs.map((row) => row.file),
        ["B", "C"],
    );
    assert.deepEqual(inputs[0].origins, ["verified-b", "verified-b"]);
    assert.throws(() => groupPackages(b.rpm.version, [c]), /newer/);
    assert.throws(
        () =>
            groupPackages(c.rpm.version, [
                b,
                { ...b, rpm: { ...b.rpm, rpmSha256: sha256("changed") } },
            ]),
        /different RPM/,
    );
});
