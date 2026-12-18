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
    if (side === "reference") return checkTree(context.apps.reference, context.reference);
    const installation = context.trial ?? identicalRuntime(run.record, context, phase);
    if (!installation) return;
    const { root, app, inventory } = installation;
    const receipt = launcherReceipt(root, runtime);
    save(join(run.dir, `${phase}-launcher.json`), receipt);
    verifyLauncher(run.record, phase, receipt);
    return checkTree(app, inventory);
}

export function requireRuntimeEvidence({ official, access, published, targetFile }) {
    const needsRuntime = [access.installed, published].some((row) => row?.status === "admitted");
    if (needsRuntime && !sameBuild(official))
        assert(targetFile, "外部运行时复验需要签名目标包，请指定 --target-rpm 或 --discover。");
}

function external(phase) {
    return phase === "selected" || phase === "published";
}

function identicalRuntime({ official }, context, phase) {
    if (!external(phase)) return;
    assert(sameBuild(official), "external launcher requires the exact private RPM");
    return {
        root: context.referenceRoot,
        app: context.apps.reference,
        inventory: context.reference,
    };
}

export function verifyTrialWindow(dir, record, phase) {
    if (!record.lab && !external(phase)) return;
    assert(record.lab || sameBuild(record.official));
    verifyLauncher(record, phase, json(join(dir, `${phase}-launcher.json`)));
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
