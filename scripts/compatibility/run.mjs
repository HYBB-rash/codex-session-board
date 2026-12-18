import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { crossCheck } from "./audit.mjs";
import { build, exercise, indexBoth } from "./checks.mjs";
import { packageCandidate } from "./delivery.mjs";
import { begin, json, save } from "./evidence.mjs";
import { discover, verifyFeed } from "./feed.mjs";
import { canInspect, inspectBlockedUpdate } from "./inspection.mjs";
import {
    extract,
    launchers,
    requireAdmission,
    sameBuild,
    selectedRuntime,
    vendor,
    verifyBuilds,
} from "./official.mjs";
import { repair } from "./repair.mjs";
import { selectedFiles } from "./selection.mjs";
import { checkout, cleanController, git, head } from "./workspace.mjs";

const root = resolve(import.meta.dirname, "../..");

function pin(record, options) {
    const controller = head(root);
    assert(cleanController(root), "controller must be clean, with no hidden or untracked source");
    const requested = options.baseline ?? controller;
    assert.match(requested, /^[a-f0-9]{8,40}$/);
    const baseline = git(root, "rev-parse", "--verify", `${requested}^{commit}`).toString().trim();
    git(root, "merge-base", "--is-ancestor", baseline, controller);
    Object.assign(record, {
        controller,
        baseline,
        historical: baseline !== controller,
        node: process.version,
    });
    assert(process.versions.node.startsWith("24."), "Node.js 24 required");
    assert(options["reference-rpm"], "--reference-rpm FILE is required");
    record.referenceFile = resolve(options["reference-rpm"]);
    assert(
        !(options.discover && options["target-rpm"]),
        "choose either --discover or --target-rpm",
    );
    if (options["target-rpm"]) record.targetFile = resolve(options["target-rpm"]);
}

function prepare(run, temp, options) {
    const { record } = run;
    run.step("pin", () => pin(record, options));
    if (options.discover) discover(run, temp);
    const official = run.step("rpm-verification", () => {
        record.official = vendor(record.referenceFile, record.targetFile);
        verifyFeed(run.dir, record);
        return record.official;
    });
    const { product, tools } = run.step("snapshot", () => {
        const product = checkout(root, join(temp, "product"), record.baseline).dir;
        const tools = record.historical
            ? checkout(root, join(temp, "tools"), record.controller).dir
            : product;
        record.version = json(join(product, "package.json")).version;
        return { product, tools };
    });
    build(run, product, "baseline");
    try {
        run.step("launcher-admission", () => {
            record.access = launchers(product, official);
            requireAdmission(official, record.access);
            record.selection = selectedFiles(record.access.installed);
        });
    } catch (error) {
        if (canInspect(official, record.access)) {
            try {
                inspectBlockedUpdate(run, temp, tools, product);
            } catch (diagnostic) {
                throw new Error(`${error.message}; static inspection: ${diagnostic.message}`, {
                    cause: diagnostic,
                });
            }
        }
        throw error;
    }
    const { access } = record;
    const apps = run.step("extract-reference", () =>
        extract(record.referenceFile, temp, official.reference),
    );
    record.host = run.step("build-digests", () => verifyBuilds(product, apps, access));
    if (record.historical) build(run, tools, "controller");
    const context = { root, temp, apps, product, tools };
    return { ...context, roles: indexBoth(run, context) };
}

function unchanged(run, { product, tools, apps }) {
    const { record } = run;
    assert.equal(head(root), record.controller, "controller revision changed");
    for (const dir of new Set([root, product, tools])) git(dir, "diff", "--quiet", "HEAD", "--");
    assert.deepEqual(
        launchers(product, record.official),
        record.access,
        "launcher or installation changed",
    );
    assert.equal(verifyBuilds(product, apps, record.access), record.host);
}

async function evaluate(run, context, options) {
    const { product, tools } = context;
    const reference = exercise(run, context, product, "before", "reference");
    const candidate = exercise(run, context, product, "before", "candidate");
    if (candidate.status === "pass") {
        if (run.record.access.installed.status === "admitted") {
            const selected = run.step("selected-runtime", () =>
                selectedRuntime(product, run.record),
            );
            exercise(run, context, selected, "selected", "candidate");
        }
        run.step("confirm-inputs", () => unchanged(run, context));
        return "compatible";
    }
    assert(!sameBuild(run.record.official), "inconsistent same-build windows; repair refused");
    const compiler = await import(pathToFileURL(join(tools, "scripts/compatibility/adapter.mjs")));
    const fixed = repair(
        run,
        { ...context, compiler },
        { reference, candidate },
        options["retry-blocked"],
    );
    build(run, fixed, "verification");
    exercise(run, context, fixed, "after", "candidate");
    exercise(run, context, fixed, "after", "reference");
    run.command("typecheck", fixed, "npm", ["run", "typecheck"]);
    const publish = packageCandidate(run, context, fixed);
    run.step("confirm-inputs", () => unchanged(run, context));
    run.record.candidate = run.step("hold-for-review", publish);
    return "pending";
}

export async function maintain(options) {
    const run = begin(options["state-dir"]);
    console.error(`[maintenance] ${run.dir}`);
    let temp;
    try {
        temp = mkdtempSync(join(run.root, ".work-"));
        const context = prepare(run, temp, options);
        const status = await evaluate(run, context, options);
        const proof = JSON.parse(JSON.stringify({ ...run.record, status }));
        run.step("audit-evidence", () => crossCheck(root, run.dir, proof));
        assert.equal(head(root), run.record.controller, "controller revision changed");
        assert(cleanController(root), "controller checkout changed during verification");
        assert.deepEqual(selectedFiles(run.record.access.installed), run.record.selection);
        return run.finish(status);
    } catch (error) {
        if (run.record.candidate)
            rmSync(join(run.dir, "delivery"), { recursive: true, force: true });
        save(join(run.dir, "failure.log"), error.stack ?? String(error));
        return run.finish("blocked", error.message);
    } finally {
        if (temp) rmSync(temp, { recursive: true, force: true, maxRetries: 2 });
    }
}
