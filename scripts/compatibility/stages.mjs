import assert from "node:assert/strict";
import { basename, join } from "node:path";
import { regular } from "./workspace.mjs";

function checkCommand(dir, step, [program, ...prefix], exitCode) {
    const { name, args, log, signal } = step;
    assert.equal(basename(step.program), program, name);
    assert.deepEqual(
        args.slice(0, prefix.length).map((arg) => basename(arg)),
        prefix,
        name,
    );
    assert.equal(signal, null, name);
    assert.equal(step.exitCode, exitCode, name);
    assert.equal(log, `logs/${name}.log`);
    assert(regular(join(dir, log)).size > 0, `empty execution log: ${name}`);
}

export function verifyStages(dir, record, final) {
    let cursor = 0;
    function requireStep(name, command, exitCode = 0) {
        const step = record.steps[cursor++];
        assert.equal(step?.name, name, `missing or unexpected stage at ${name}`);
        assert.equal(step.status, "pass", name);
        assert(Number.isSafeInteger(step.durationMs) && step.durationMs >= 0, name);
        if (command) checkCommand(dir, step, command, exitCode);
        return step;
    }
    function build(phase) {
        requireStep(`${phase}-dependencies`, ["npm", "ci"]);
        requireStep(`${phase}-build`, ["npm", "run", "build"]);
    }
    function window(name, exitCode) {
        requireStep(name, ["bash", "window.sh"], exitCode);
        requireStep(`${name}-proof`);
    }

    const repair = record.status === "pending";
    assert.equal(record.historical, record.baseline !== record.controller);
    for (const stage of ["pin", "rpm-verification", "snapshot"]) requireStep(stage);
    build("baseline");
    for (const stage of ["launcher-admission", "extract-reference", "build-digests"])
        requireStep(stage);
    if (record.historical) build("controller");
    for (const side of ["reference", "candidate"])
        requireStep(`index-${side}`, ["node", "composer-build.mjs", "index"]);
    requireStep("mode-evidence");
    window("before-reference");
    window("before-candidate", repair ? 3 : 0);
    if (repair) verifyRepair(record, { requireStep, build, window });
    else if (record.access.installed.status === "admitted") {
        const { release } = record.access.installed;
        assert.match(release, /^[a-f0-9]{64}$/);
        requireStep("selected-runtime");
        requireStep("selected-candidate", ["bash", "window.sh", "chatgpt", release]);
        requireStep("selected-candidate-proof");
    }
    requireStep("confirm-inputs");
    if (repair) requireStep("hold-for-review");
    if (final) requireStep("audit-evidence");
    assert.equal(cursor, record.steps.length, "unexpected maintenance stages");
}

function verifyRepair(record, { requireStep, build, window }) {
    requireStep("diagnose-regression");
    requireStep("claim-task");
    assert([0, 1, 2].includes(record.agentCalls));
    for (let i = 1; i <= record.agentCalls; i++) {
        const step = requireStep(`agent-${i}`);
        assert.equal(step.transient, i !== record.agentCalls);
    }
    requireStep("audit-edits");
    requireStep("clean-patch-replay");
    build("verification");
    window("after-candidate");
    window("after-reference");
    requireStep("typecheck", ["npm", "run", "typecheck"]);
    verifyDelivery(record, requireStep, window);
}

function verifyDelivery(record, requireStep, window) {
    requireStep("candidate-gates", [
        "python3",
        "-B",
        "snapshot.py",
        record.baseline,
        record.repair.patchSha256,
        record.taskId,
    ]);
    requireStep("candidate-identity");
    requireStep("compare-tested-runtime", ["python3", "-B", "release_gate.py", "--identify"]);
    requireStep("extract-archive", ["tar", "-xzf", basename(record.candidate.path)]);
    requireStep("isolated-install", ["node", "install.mjs", "install", record.candidate.version]);
    requireStep("installed-detect", ["node", "codex-enhancer.js", "detect"]);
    window("installed-candidate");
    window("installed-reference");
    requireStep("isolated-uninstall", [
        "node",
        "install.mjs",
        "uninstall",
        record.candidate.version,
    ]);
}
