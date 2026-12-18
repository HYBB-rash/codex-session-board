import assert from "node:assert/strict";
import { join } from "node:path";
import { catalog, collect, verifyCatalog } from "./catalog.mjs";
import { qualifyWindow, scan } from "./checks.mjs";
import { plan, supplemental } from "./decision.mts";
import { diagnose } from "./diagnosis.mjs";
import { automatic } from "./enrollment.mjs";
import { json, save } from "./evidence.mjs";
import { admission } from "./official.mjs";
import { distribution, publishedSides } from "./publication.mjs";
import { taskInputs } from "./repair.mjs";
import { rpcContract } from "./rpc-contract.mjs";
import { installVariant, verifyVariant } from "./rpm-lab.mjs";

function compare(dir, index) {
    const base = json(join(dir, "indexes/reference/index.json"));
    const analysis = diagnose(base, index);
    assert.equal(analysis.decision, "runtime-verification-required", analysis.reason);
    return analysis;
}

function setup(run, context, side) {
    const { record, dir } = run;
    const entry = record.variants[side];
    entry.access = admission(context.product, entry.rpm);
    const receipt = run.step(`install-${side}`, () => installVariant(run, context.temp, side));
    context.installations[side] = receipt;
    context.apps[side] = receipt.app;
    const index = scan(run, context, side);
    run.step(`evidence-${side}`, () => {
        const analysis = compare(dir, index);
        save(join(dir, `${side}.json`), analysis);
        entry.counts = analysis.counts;
        entry.rpc = rpcContract(index);
        context.roles[side] = analysis.roles.candidate;
    });
    return qualifyWindow(run, context, context.product, "before", side);
}

export function assessVariants(run, context, options, reference, compiler) {
    const { record, root } = run;
    run.step("signed-set", () => {
        record.collection = collect(root, record, options);
        Object.assign(record, catalog(root, record));
    });
    context.installations = {};
    const observations = {};
    for (const side of Object.keys(record.variants)) observations[side] = setup(run, context, side);
    if (record.published && supplemental(record).length) {
        record.distribution = run.step("published-set", () => distribution(record, context.temp));
        for (const side of publishedSides(record))
            qualifyWindow(run, context, join(context.temp, "published"), "published", side);
    }
    if (!Object.keys(observations).length) return;
    run.step("review-set", () => {
        if (plan(record) !== "repair") return;
        for (const input of taskInputs(record, context.roles).additional) {
            const candidate = observations[input.key];
            if (!input.trial.needsProfile)
                assert.equal(candidate.status, "pass", "regression on a supported release");
            else {
                const task = compiler.prepareTask(context.product, input, { reference, candidate });
                assert(automatic(task), "an additional version needs independent semantic repair");
            }
        }
    });
}

export function verifyVariants(dir, record, roles) {
    const state = join(dir, "../..");
    verifyCatalog(state, record);
    for (const [side, entry] of Object.entries(record.variants)) {
        verifyVariant(dir, record, side);
        const index = json(join(dir, "indexes", side, "index.json"));
        const analysis = compare(dir, index);
        assert.deepEqual(json(join(dir, `${side}.json`)), analysis);
        assert.deepEqual(analysis.counts, entry.counts);
        assert.deepEqual(entry.rpc, rpcContract(index));
        const { version, archiveSha256, rendererSha256 } = entry.lab.expected;
        assert.equal(analysis.report.candidate.version, version);
        assert.deepEqual(analysis.report.candidate.archives, {
            "app.asar": archiveSha256,
            "webview.asar": rendererSha256,
        });
        roles[side] = analysis.roles.candidate;
    }
}

export function repeatVariants(run, context, product, phase) {
    for (const side of Object.keys(run.record.variants ?? {}))
        qualifyWindow(run, context, product, phase, side);
}
