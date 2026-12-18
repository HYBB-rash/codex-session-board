import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { build, indexBoth } from "./checks.mjs";
import { extract, extractPackage, observedAssets, vendor, verifyAssets } from "./official.mjs";

export function canInspect({ reference, candidate }, access) {
    return (
        access?.reference.status === "admitted" &&
        access.candidate.status === "launcher-blocked" &&
        candidate.version.localeCompare(reference.version, "en", { numeric: true }) > 0
    );
}

export function summarizeDrift({ reference, candidate }) {
    const fields = ["id", "entry", "exports", "sha256"];
    return Object.fromEntries(
        ["mode", "commands", "preference"].map((key) => [
            key,
            fields.filter(
                (field) => !isDeepStrictEqual(reference[key][field], candidate[key][field]),
            ),
        ]),
    );
}

export function inspectBlockedUpdate(run, temp, tools, product) {
    const { record } = run;
    const { access, official, targetFile, referenceFile } = record;
    assert(canInspect(official, access));
    const apps = run.step("static-resources", () => {
        const apps = extract(referenceFile, temp, official.reference);
        verifyAssets(apps.reference, access.reference.expected);
        if (targetFile) {
            const dir = join(temp, "unadmitted");
            mkdirSync(dir);
            apps.candidate = extractPackage(targetFile, dir, official.candidate);
        }
        return apps;
    });
    const observed = run.step("static-identity", () =>
        observedAssets(apps.candidate, official.candidate.version),
    );
    const inspection = { observed, activation: false, runtime: "NOT RUN" };
    record.inspection = inspection;
    if (record.historical) build(run, tools, "controller");
    const roles = indexBoth(run, { tools, apps }, observed);
    const { stdout } = run.command("renderer-guard-fixture", product, process.execPath, [
        join(tools, "acceptance/live/compatibility/renderer-guard.mjs"),
        roles.reference.renderer,
        roles.candidate.renderer,
    ]);
    run.step("confirm-static-inputs", () => {
        assert.deepEqual(vendor(referenceFile, targetFile), official);
        verifyAssets(apps.reference, access.reference.expected);
        verifyAssets(apps.candidate, observed);
        inspection.drift = summarizeDrift(roles);
        inspection.guardFixture = JSON.parse(stdout);
    });
}
