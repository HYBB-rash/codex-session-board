import assert from "node:assert/strict";
import { join } from "node:path";
import { json, save } from "./evidence.mjs";
import { checkTree, signedInventory } from "./inventory.mjs";
import { admission, extract, hostBuild, verifyAssets } from "./official.mjs";
import { expectedBuild, experiment } from "./qualification.mjs";
import { installTrial } from "./rpm-lab.mjs";
import { launcherReceipt, verifyLauncher } from "./rpm-namespace.mjs";

export function prepareApps(run, temp) {
    const { record } = run;
    const { referenceFile, official, access } = record;
    const base = run.step("extract-reference", () => {
        const reference = signedInventory(referenceFile, official.reference);
        assert.deepEqual(reference.receipt.expected, access.reference.expected);
        const apps = extract(referenceFile, temp, official.reference);
        checkTree(apps.reference, reference);
        return { apps, reference };
    });
    const trial = experiment(official, access)
        ? run.step("private-rpm", () => installTrial(run, temp))
        : undefined;
    if (trial) base.apps.candidate = trial.app;
    return { ...base, trial };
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
    if (!context.trial) return;
    const { root, app, inventory } = context.trial;
    const receipt = launcherReceipt(root, runtime);
    save(join(run.dir, `${phase}-launcher.json`), receipt);
    verifyLauncher(run.record, phase, receipt);
    return checkTree(app, inventory);
}

export function verifyTrialWindow(dir, record, phase) {
    if (!record.lab) return;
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
