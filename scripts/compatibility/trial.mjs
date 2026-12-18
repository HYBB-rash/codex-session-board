import assert from "node:assert/strict";
import { join } from "node:path";
import { json, save } from "./evidence.mjs";
import { checkTree } from "./inventory.mjs";
import { admission, hostBuild, sameBuild, verifyAssets } from "./official.mjs";
import { expectedBuild, experiment } from "./qualification.mjs";
import { installReference, installTrial } from "./rpm-lab.mjs";
import { launcherReceipt, verifyLauncher } from "./rpm-namespace.mjs";

export function prepareApps(run, temp) {
    const { record } = run;
    const { official, access } = record;
    requireRuntimeEvidence(record);
    const base = run.step("extract-reference", () => installReference(run, temp));
    const trial = experiment(official, access)
        ? run.step("private-rpm", () => installTrial(run, temp))
        : undefined;
    return {
        apps: { reference: base.app, candidate: trial?.app ?? "/usr/lib/chatgpt" },
        reference: base.inventory,
        referenceRoot: base.root,
        trial,
    };
}

export function verifyHosts(context, record) {
    const { apps, product, trial, reference } = context;
    checkTree(apps.reference, reference);
    verifyAssets(apps.candidate, expectedBuild(record, "candidate"));
    if (trial) checkTree(trial.app, trial.inventory);
    const host = context.verifiedProduct ?? product;
    const { installed } = record.official;
    if (trial && admission(host, installed).status !== "admitted") {
        assert(!context.verifiedProduct, "repaired launcher cannot verify installed RPM");
        return null;
    }
    return hostBuild(host, installed.version);
}

export function trialBeforeWindow(run, context, runtime, phase, side) {
    if (!requiresReceipt(run.record, side, phase)) return;
    const installation = checkRoot(context, side);
    const { root, app, inventory } = installation;
    const receipt = launcherReceipt(root, runtime);
    save(launcherFile(run.dir, phase, side), receipt);
    verifyLauncher(launcherScope(run.record, side), phase.replace(/-zh$/, ""), receipt);
    return checkTree(app, inventory);
}

export function requireRuntimeEvidence({ official, access, published, targetFile }) {
    const needsRuntime = [access.installed, published].some((row) => row?.status === "admitted");
    if (needsRuntime && !sameBuild(official))
        assert(targetFile, "外部运行时复验需要签名目标包，请指定 --target-rpm 或 --discover。");
}

function requiresReceipt({ official, lab }, side, phase) {
    if (side !== "candidate" || lab || sameBuild(official)) return true;
    assert(
        !/^(selected|published)(-zh)?$/.test(phase),
        "external launcher requires the exact private RPM",
    );
    return false;
}

function checkRoot(context, side) {
    if (side !== "candidate" && side !== "reference") return context.installations[side];
    if (side === "candidate" && context.trial) return context.trial;
    const app = context.apps.reference;
    const root = join(app, "../../..");
    assert(root !== "/" && app === join(root, "usr/lib/chatgpt"));
    if (context.referenceRoot) assert.equal(context.referenceRoot, root);
    return { root, app, inventory: context.reference };
}

function launcherFile(dir, phase, side) {
    const name = side === "candidate" ? phase : `${phase}-${side}`;
    return join(dir, `${name}-launcher.json`);
}

function launcherScope(record, side) {
    if (side === "candidate") return record;
    if (side === "reference")
        return {
            official: { candidate: record.official.reference },
            access: { candidate: record.access.reference },
        };
    const { rpm, lab, access } = record.variants[side];
    return { official: { candidate: rpm }, access: { candidate: access }, lab };
}

export function verifyTrialWindow(dir, record, phase, side = "candidate") {
    if (!requiresReceipt(record, side, phase)) return;
    const scoped = launcherScope(record, side);
    verifyLauncher(scoped, phase.replace(/-zh$/, ""), json(launcherFile(dir, phase, side)));
}

export function reviewData({ official, lab, baseline, controller }, roles) {
    const { name, headerSha256, payloadSha256, rpmSha256, signature } = official.candidate;
    return {
        schemaVersion: 1,
        scope: "isolated-fedora-x86_64",
        baseline,
        controller,
        package: { name, headerSha256, payloadSha256, rpmSha256, signature },
        ...lab,
        renderer: roles.candidate.renderer,
        requiresHumanReview: true,
    };
}
