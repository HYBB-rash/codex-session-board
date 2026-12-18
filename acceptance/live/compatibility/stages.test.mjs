import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { verifyStages } from "../../../scripts/compatibility/stages.mjs";

function compatible(dir) {
    const commands = {
        "baseline-dependencies": ["npm", "ci", "--no-fund", "--no-audit", "--prefer-offline"],
        "baseline-build": ["npm", "run", "build"],
        "index-reference": ["node", "scripts/composer-build.mjs", "index"],
        "index-candidate": ["node", "scripts/composer-build.mjs", "index"],
        "before-reference": ["/usr/bin/bash", "acceptance/live/compatibility/window.sh"],
        "before-candidate": ["/usr/bin/bash", "acceptance/live/compatibility/window.sh"],
    };
    const ordered = [
        "pin",
        "rpm-verification",
        "snapshot",
        "baseline-dependencies",
        "baseline-build",
        "launcher-admission",
        "extract-reference",
        "build-digests",
        "index-reference",
        "index-candidate",
        "mode-evidence",
        "before-reference",
        "before-reference-proof",
        "before-candidate",
        "before-candidate-proof",
        "confirm-inputs",
        "audit-evidence",
        "cleanup-workspace",
        "seal-qualification",
    ];
    mkdirSync(join(dir, "logs"));
    const steps = ordered.map((name) => {
        const step = { name, status: "pass", durationMs: 1 };
        if (!commands[name]) return step;
        const [program, ...args] = commands[name];
        const log = `logs/${name}.log`;
        writeFileSync(join(dir, log), "fixture");
        return { ...step, program, args, log, exitCode: 0, signal: null };
    });
    const access = { installed: { status: "not-installed" } };
    const source = { historical: false, controller: "same", baseline: "same" };
    return { ...source, status: "compatible", steps, access };
}

test("a passing source checkout does not attest to a different installed release", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "selected-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const record = compatible(dir);
    const release = "a".repeat(64);
    record.access.installed = { status: "admitted", release };
    assert.throws(() => verifyStages(dir, record, true), /desktop-handoff/);
    const index = record.steps.findIndex((s) => s.name === "extract-reference");
    record.steps.splice(index, 0, { name: "desktop-handoff", status: "pass", durationMs: 1 });
    assert.throws(() => verifyStages(dir, record, true), /selected-runtime/);
    const command = structuredClone(record.steps.find((s) => s.name === "before-candidate"));
    command.name = "selected-candidate";
    command.log = "logs/selected-candidate.log";
    command.args.push("/usr/lib/chatgpt", join(dir, "releases", release));
    writeFileSync(join(dir, command.log), "fixture");
    const pass = { status: "pass", durationMs: 1 };
    record.steps.splice(-4, 0, { ...pass, name: "selected-runtime" }, command, {
        ...pass,
        name: "selected-candidate-proof",
    });
    verifyStages(dir, record, true);
    command.exitCode = 3;
    assert.throws(() => verifyStages(dir, record, true));
    command.exitCode = 0;
    command.args[2] = join(dir, "product");
    assert.throws(() => verifyStages(dir, record, true));
});

test("missing stage, command, log, exit, or verification can never be covered by other passing steps", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "stages-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const record = compatible(dir);
    verifyStages(dir, record, true);
    for (const step of record.steps) {
        const steps = record.steps.filter((s) => s !== step);
        assert.throws(() => verifyStages(dir, { ...record, steps }, true));
        if (!step.program) continue;
        for (const missing of ["program", "args", "exitCode", "signal", "log"]) {
            const broken = structuredClone(record);
            delete broken.steps.find((s) => s.name === step.name)[missing];
            assert.throws(() => verifyStages(dir, broken, true));
        }
    }
    assert.throws(() => verifyStages(dir, { ...record, status: "pending" }, true));
    assert.throws(() =>
        verifyStages(dir, { ...record, steps: [...record.steps, record.steps[0]] }, true),
    );
    rmSync(join(dir, record.steps.find((s) => s.program).log));
    assert.throws(() => verifyStages(dir, record, true));
});

test("command receipts reject alternate executables, a dry run or an empty execution log", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "receipts-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const original = compatible(dir);
    for (const mutate of [
        (step) => (step.program = "/other/npm"),
        (step) => (step.args[1] = "path/build"),
        (step) => step.args.push("--dry-run"),
        (step) => writeFileSync(join(dir, step.log), "\n"),
    ]) {
        const changed = structuredClone(original);
        mutate(changed.steps.find((s) => s.name === "baseline-build"));
        assert.throws(() => verifyStages(dir, changed, true));
    }
});

test("a teardown error cannot replace an earlier controller failure or follow the terminal receipt", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "maintenance-end-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const { syncBuiltinESMExports } = await import("node:module");
    const { default: fs } = await import("node:fs");
    const { maintain } = await import("../../../scripts/compatibility/run.mjs");
    const { verifyEvidence } = await import("../../../scripts/compatibility/evidence.mjs");
    const remove = fs.rmSync;
    fs.rmSync = (path, options) => {
        remove(path, options);
        if (path.startsWith(join(dir, ".work-"))) throw new Error("simulated cleanup failure");
    };
    syncBuiltinESMExports();
    try {
        assert.equal(await maintain({ "state-dir": dir }), 2);
    } finally {
        fs.rmSync = remove;
        syncBuiltinESMExports();
    }
    const runs = join(dir, "runs");
    const run = join(runs, fs.readdirSync(runs)[0]);
    const receipt = verifyEvidence(run);
    assert.equal(receipt.status, "blocked");
    assert.deepEqual(
        receipt.steps.map((s) => [s.name, s.status]),
        [
            ["pin", "failed"],
            ["cleanup-workspace", "failed"],
        ],
    );
    assert.match(receipt.blocked, /.+另有异常：simulated cleanup failure/s);
    assert.equal(receipt.candidate, undefined);
    assert.match(fs.readFileSync(join(run, "failure.log"), "utf8"), /simulated cleanup failure/);
});
