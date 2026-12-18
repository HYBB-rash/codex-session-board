import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { verifyInvocation } from "./agent.mjs";
import { verifyCatalog } from "./catalog.mjs";
import { checkedWindow } from "./checks.mjs";
import { reproduce } from "./corroboration.mjs";
import { verifyCoverage } from "./coverage.mjs";
import { addsSupport, conclusion, decision, developmentOnly, outcomes, plan } from "./decision.mts";
import { validatePackage } from "./delivery.mjs";
import { diagnose } from "./diagnosis.mjs";
import { automatic, profileChange, reviewedFiles } from "./enrollment.mjs";
import { json, verifyEvidence } from "./evidence.mjs";
import { verifyFeed } from "./feed.mjs";
import { verifyHandoff } from "./handoff.mjs";
import { localePolicy, requiredCases } from "./languages.mjs";
import { inLedger } from "./lock.mjs";
import { verifyVariants } from "./matrix.mjs";
import { fileHash, sameBuild, vendor } from "./official.mjs";
import { candidateVersion, preparation } from "./origin.mjs";
import { nodeDigest, verifyExit } from "./progress.mjs";
import { publishedSides, verifyPublished } from "./publication.mjs";
import { bindInputs, expectedBuild, rpcFor, rpmFor, runtimeRpm } from "./qualification.mjs";
import { adapterEdits, requireNotDeclined } from "./refusal.mjs";
import { taskInputs } from "./repair.mjs";
import { rpcContract } from "./rpc-contract.mjs";
import { verifyTrial } from "./rpm-lab.mjs";
import { selectedFiles } from "./selection.mjs";
import {
    observationExit,
    verifyPackageCommands,
    verifyStages,
    verifyWindowInputs,
} from "./stages.mjs";
import { requireRuntimeEvidence, reviewData, verifyTrialWindow } from "./trial.mjs";
import { checkout, git, head, matchesSource, sha256, status } from "./workspace.mjs";

export function verifyTaskEvidence(task, record, roles, before, edits) {
    assert.deepEqual(task.inputs, taskInputs(record, roles), "wrong repair provenance");
    assert.deepEqual(task.expected, before.reference.state);
    assert.deepEqual(task.observed, before.candidate.state);
    for (const side of ["reference", "candidate"])
        assert.deepEqual(task.loaded[side], before[side].factories, "wrong repair factory");
    const sites = Object.keys(task.sites).sort();
    assert.deepEqual(edits.map((edit) => edit.site).sort(), sites);
    for (const edit of edits) assert.equal(edit.path, task.sites[edit.site].path);
    assert.deepEqual(
        [...new Set(edits.map((edit) => edit.path))].sort(),
        task.allowedFiles.toSorted(),
    );
}

function verifyProposal(dir, record, roles, before) {
    const { repair } = record;
    const task = json(join(dir, "task.json"));
    const { taskId, ...body } = task;
    assert.equal(taskId, sha256(JSON.stringify(body)));
    assert.equal(taskId, record.taskId);
    assert.equal(taskId, repair.taskId);
    assert.deepEqual(repair.files, reviewedFiles(task));
    assert.equal(fileHash(join(dir, "repair.patch")), repair.patchSha256);
    assert.deepEqual(adapterEdits(readFileSync(join(dir, "repair.patch"))), repair.adapterEdits);
    let origin = dir;
    if (repair.reused) {
        assert.match(repair.reused, /^\d+-[a-zA-Z0-9]+$/);
        origin = join(dirname(dir), repair.reused);
        const prior = verifyEvidence(origin);
        assert.equal(prior.status, "pending");
        assert.equal(prior.repair.patchSha256, repair.patchSha256);
        assert.equal(prior.taskId, taskId);
    }
    if (automatic(task)) {
        assert.equal(repair.method, "verified-profile");
        assert(["menu-regression", "pass"].includes(before.candidate.status));
        assert.equal(record.agentCalls, 0);
        for (const key of ["agent", "nonce", "thread", "usage", "eventsSha256"])
            assert(!Object.hasOwn(repair, key));
        return verifyTaskEvidence(task, record, roles, before, []);
    }
    assert.equal(repair.method, "codex");
    assert.match(repair.agent, /^agent-[12]$/);
    const agent = join(origin, repair.agent);
    const { receipt, thread, answer, usage } = verifyInvocation(agent, task, repair.nonce);
    assert.equal(receipt.eventsSha256, repair.eventsSha256);
    assert.equal(receipt.exitCode, 0);
    if (repair.reused) assert.equal(record.agentCalls, 0);
    else {
        assert.equal(repair.agent, `agent-${record.agentCalls}`);
        assert.equal(stage(record, repair.agent).exitCode, 0);
        assert.deepEqual(stage(record, repair.agent).usage, usage);
    }
    assert.equal(thread, repair.thread);
    assert.deepEqual(usage, repair.usage);
    assert.equal(answer.reason, repair.reason);
    verifyTaskEvidence(task, record, roles, before, answer.edits);
}

function sourceFingerprint(root, dir, record) {
    const temp = mkdtempSync(join(tmpdir(), "compatibility-audit-"));
    try {
        const { dir: source } = checkout(root, join(temp, "verified"), record.baseline);
        if (!record.preparation) {
            const task = json(join(dir, "task.json"));
            if (automatic(task)) assert.equal(record.bindingReplay, undefined);
            else assert.deepEqual(reproduce(source, task, record.historical), record.bindingReplay);
            const generated = profileChange(source, task.inputs);
            git(source, "apply", join(dir, "repair.patch"));
            for (const [path, text] of Object.entries(generated))
                assert.equal(
                    readFileSync(join(source, path), "utf8"),
                    text,
                    "non-deterministic admission patch",
                );
            assert.deepEqual(
                status(source),
                record.repair.files.toSorted().map((path) => ({ path, status: " M" })),
            );
            git(source, "add", "--", ...record.repair.files);
            assert.equal(git(source, "write-tree").toString().trim(), record.repair.tree);
        }
        const code = [
            "import sys",
            "from pathlib import Path",
            "sys.path.insert(0,sys.argv[1])",
            "from release_identity import source_files, fingerprint",
            "print(fingerprint(source_files(Path(sys.argv[2]))))",
        ].join("\n");
        return execFileSync("python3", ["-I", "-B", "-c", code, join(root, "acceptance"), source], {
            encoding: "utf8",
            timeout: 30000,
        }).trim();
    } finally {
        rmSync(temp, { recursive: true, force: true });
    }
}

function stage(record, name) {
    const matches = record.steps.filter((x) => x.name === name);
    assert.equal(matches.length, 1, `missing or duplicate stage: ${name}`);
    const [result] = matches;
    assert.equal(result.status, "pass", name);
    if (result.program) assert.equal(result.exitCode, observationExit(record, name), name);
    return result;
}

function verifyWindows(
    dir,
    record,
    roles,
    phase,
    sides = ["reference", "candidate", ...Object.keys(record.variants ?? {})],
) {
    const results = {};
    for (const side of sides) {
        for (const key of requiredCases(record, `${phase}-${side}`)) {
            const checked = key.slice(0, -side.length - 1);
            verifyTrialWindow(dir, record, checked, side);
            const spec = json(join(dir, `${key}.case.json`));
            assert.equal(spec.version, rpmFor(record, side).version);
            assert.deepEqual(spec.rpm, runtimeRpm(rpmFor(record, side)));
            assert.deepEqual(spec.rpc, rpcFor(record, side));
            assert.deepEqual(spec.roles, roles[side]);
            const exit = stage(record, key);
            const regression = observationExit(record, key) === 3;
            assert.equal(exit.exitCode, regression ? 3 : 0);
            const stdout = readFileSync(join(dir, "logs", `${key}.log`), "utf8");
            const { evidence: proof, controls } = checkedWindow(
                { stdout, status: exit.exitCode },
                spec,
                regression,
            );
            assert.deepEqual(
                record.negativeChecks[key],
                controls,
                "missing window verifier self-checks",
            );
            const { factories, nonce, ...details } = proof;
            assert.deepEqual(details, record.windows[key]);
            if (checked === phase) results[side] = proof;
        }
    }
    return results;
}

function archives(root, dir, record) {
    const { candidate } = record;
    assert.equal(candidate.version, candidateVersion(record));
    assert.match(candidate.version, /^\d+\.\d+\.\d+-p1\.[\da-f]{12}$/);
    const folder = join(dir, "delivery", candidate.version);
    const { manifest, gate, status } = validatePackage(folder, record);
    assert.deepEqual(record.gate, { ...status, checksMs: manifest.durationMs });
    assert.equal(manifest.candidate.sourceSha256, sourceFingerprint(root, dir, record));
    const independent = json(join(dir, "archive-comparison.json"));
    assert.deepEqual(independent.archives, gate.archives);
    assert.deepEqual(independent.candidate, manifest.candidate);
    for (const [platform, archive] of Object.entries(gate.archives)) {
        const file = `session-board-${candidate.version}-${platform}.tar.gz`;
        assert.deepEqual(manifest.archives[platform], { ...archive, file });
        assert.equal(fileHash(join(folder, file)), archive.archiveSha256);
        if (platform === "linux-x86_64") {
            assert.equal(candidate.path, join(folder, file));
            assert.equal(candidate.sha256, archive.archiveSha256);
            assert.equal(candidate.runtimeSha256, archive.runtimeSha256);
        }
    }
    installation(dir, record);
}

function installation(dir, record) {
    const { candidate } = record;
    const install = (action) =>
        JSON.parse(readFileSync(join(dir, "logs", `isolated-${action}.log`), "utf8"));
    const receipt = install("install");
    const detected = json(join(dir, "logs/installed-detect.log"));
    assert.equal(detected.appDir, "/usr/lib/chatgpt");
    assert.equal(detected.binary, join(detected.appDir, "ChatGPT"));
    assert.equal(detected.build, record.host);
    assert.equal(
        receipt.installed,
        join(
            detected.dataDir,
            "../../data/codex-enhancer/official/state/releases",
            receipt.release,
        ),
    );
    assert.equal(receipt.version, candidate.version);
    assert.equal(receipt.action, "install");
    assert.deepEqual(install("uninstall"), { ...receipt, action: "uninstall" });
    assert.equal(receipt.build, record.host);
    assert.equal(receipt.release, candidate.installation.release);
    assert.equal(receipt.desktopSha256, candidate.installation.desktopSha256);
    assert.equal(receipt.files, candidate.installation.files);
    assert(candidate.installation.launcherRemoved);
}

function verifyAnalysis(dir, record) {
    const indexes = ["reference", "candidate"].map((side) =>
        json(join(dir, "indexes", side, "index.json")),
    );
    assert.deepEqual(record.rpc, {
        reference: rpcContract(indexes[0]),
        candidate: rpcContract(indexes[1]),
    });
    const analysis = diagnose(...indexes, { health: sameBuild(record.official) });
    assert.equal(analysis.decision, "runtime-verification-required");
    assert.deepEqual(analysis, json(join(dir, "analysis.json")));
    assert.deepEqual(analysis.counts, record.scan.counts);
    for (const side of ["reference", "candidate"]) {
        const { archiveSha256, rendererSha256, version } = expectedBuild(record, side);
        assert.equal(analysis.report[side].version, version);
        assert.deepEqual(analysis.report[side].archives, {
            "app.asar": archiveSha256,
            "webview.asar": rendererSha256,
        });
    }
    return analysis;
}

export function crossCheck(root, dir, record, final = false, protect) {
    assert.equal(record.releaseReady, false);
    assert(
        Object.hasOwn(outcomes, record.status) && record.status !== "blocked",
        "not a completed qualification",
    );
    const expected = plan(record);
    assert.equal(
        record.status,
        expected === "repair" || expected === "prepare" ? "pending" : expected,
        "wrong maintenance action",
    );
    assert.deepEqual(
        record.decision,
        decision(record, record.status),
        "incorrect maintenance scope",
    );
    if (final)
        assert.equal(record.conclusion, conclusion(record.status, record.decision.reviewEligible));
    assert.equal(record.node, process.version, "Node version changed");
    assert.equal(record.nodeSha256, nodeDigest(), "Node executable changed");
    assert.equal(record.schemaVersion, 4, "use the pinned controller for earlier evidence");
    assert.equal(record.scope, "fedora-x64-native-modes");
    assert.equal(record.localePolicy, localePolicy);
    assert(record.steps.every((s) => s.status === "pass"));
    for (const sha of [record.controller, record.baseline]) assert.match(sha, /^[0-9a-f]{40}$/);
    git(root, "merge-base", "--is-ancestor", record.baseline, record.controller);
    assert.deepEqual(
        vendor(record.referenceFile, record.targetFile),
        record.official,
        "official input changed",
    );
    verifyFeed(dir, record);
    if (record.targetSha256 !== undefined)
        assert.equal(record.targetSha256, record.official.candidate.rpmSha256);
    bindInputs(dirname(dirname(dir)), record.official, true);
    requireRuntimeEvidence(record);
    verifyTrial(dir, record);
    verifyHandoff(record);
    verifyPublished(record);
    verifyStages(dir, record, final);
    verifyWindowInputs(dir, record);
    verifyPackageCommands(record);
    assert(record.collection, "missing signed regression set");
    verifyCatalog(dirname(dirname(dir)), record, protect);
    verifyResults(root, dir, record, expected);
    if (final) {
        assert(record.execution, "missing progress journal");
        assert(
            record.invocation && record.cost && Object.hasOwn(record, "diagnostic"),
            "missing maintenance telemetry",
        );
        verifyCoverage(record);
    }
}

function verifyResults(root, dir, record, expected) {
    const analysis = verifyAnalysis(dir, record);
    if (record.lab)
        assert.deepEqual(json(join(dir, "admission.json")), reviewData(record, analysis.roles));
    verifyVariants(dir, record, analysis.roles);
    const before = verifyWindows(dir, record, analysis.roles, "before");
    if (record.published?.status === "admitted")
        verifyWindows(dir, record, analysis.roles, "published", ["candidate"]);
    verifyWindows(dir, record, analysis.roles, "published", publishedSides(record));
    if (record.access.installed.status === "admitted")
        verifyWindows(dir, record, analysis.roles, "selected", ["candidate"]);
    if (record.status === "pending") {
        if (expected === "prepare") {
            assert.deepEqual(record.preparation, preparation(root, record));
            assert.equal(record.taskId, record.preparation.taskId);
        } else {
            assert.equal(record.preparation, undefined);
            assert(!sameBuild(record.official) || addsSupport(record), "same build is health-only");
            verifyProposal(dir, record, analysis.roles, before);
            verifyWindows(dir, record, analysis.roles, "after");
        }
        verifyWindows(dir, record, analysis.roles, "installed");
        archives(root, dir, record);
        requireNotDeclined(dirname(dirname(dir)), record);
    } else {
        assert(
            !record.candidate && !record.repair && !record.preparation && record.agentCalls === 0,
        );
    }
}

export function applicability(record, { pinned, sourceMatches, installationMatches }) {
    const proven = pinned && sourceMatches && installationMatches;
    const appliesToCurrentSource = proven && !record.historical && !developmentOnly(record);
    const appliesToCurrentProduct =
        appliesToCurrentSource &&
        record.status === "compatible" &&
        record.decision?.maintenance === "complete" &&
        plan(record) === "compatible";
    let engineeringReview = "unavailable";
    if (proven && record.status === "pending")
        engineeringReview = record.historical
            ? "historical-only"
            : appliesToCurrentSource
              ? "current"
              : "development-only";
    if (appliesToCurrentProduct && record.status === "compatible")
        engineeringReview = "not-required";
    return {
        pinned,
        sourceMatches,
        installationMatches,
        appliesToCurrentSource,
        appliesToCurrentProduct,
        engineeringReview,
    };
}

export function audit(root, dir, expectedHash) {
    const reportSha256 = fileHash(join(dir, "report.json"));
    if (expectedHash !== undefined)
        assert.equal(reportSha256, expectedHash, "unexpected report SHA-256");
    const record = verifyEvidence(dir);
    const check = (protect) =>
        recordedDecision(root, dir, record, reportSha256, expectedHash, protect);
    return inLedger(dirname(dirname(dir)), check);
}

function recordedDecision(root, dir, record, reportSha256, expectedHash, protect) {
    crossCheck(root, dir, record, true, protect);
    verifyExit(
        json(join(dir, "../../observations", `${basename(dir)}.json`)),
        record,
        reportSha256,
    );
    const currentHead = head(root);
    const sourceMatches = matchesSource(root, record);
    const installed = selectedFiles(record.access.installed);
    if (record.selection)
        assert.deepEqual(record.selection, installed, "installation changed since qualification");
    const checks = applicability(record, {
        pinned: expectedHash !== undefined,
        sourceMatches,
        installationMatches: !!record.selection,
    });
    assert.equal(fileHash(join(dir, "report.json")), reportSha256, "report changed during audit");
    const bound = checks.pinned && checks.sourceMatches && checks.installationMatches;
    return {
        scope: record.scope,
        controller: record.controller,
        baseline: record.baseline,
        verifiedRecord: record.status,
        status: bound ? record.status : "blocked",
        exitCode: bound ? record.exitCode : 2,
        conclusion: bound ? record.conclusion : "已阻塞：审核摘要缺失或输入已变化",
        decision: bound ? record.decision : undefined,
        coverage: bound ? record.coverage : undefined,
        diagnostic: bound ? record.diagnostic : undefined,
        cost: bound ? record.cost : undefined,
        published: record.published,
        installed: record.access.installed,
        desktop: record.selection,
        releaseReady: false,
        reportSha256,
        currentHead,
        ...checks,
    };
}
