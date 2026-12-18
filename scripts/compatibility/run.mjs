import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { inspect } from "node:util";
import { crossCheck } from "./audit.mjs";
import { verifyCatalog } from "./catalog.mjs";
import { build, failedWindow, indexBoth, qualifyWindow } from "./checks.mjs";
import { invocation } from "./cost.mjs";
import { addsSupport, decision, plan } from "./decision.mts";
import { packageCandidate } from "./delivery.mjs";
import { begin, json, publish, save } from "./evidence.mjs";
import { discover, verifyFeed } from "./feed.mjs";
import { observeHandoff } from "./handoff.mjs";
import { canInspect, inspectBlockedUpdate } from "./inspection.mjs";
import { localePolicy } from "./languages.mjs";
import { lockLedgers } from "./lock.mjs";
import { assessVariants, repeatVariants } from "./matrix.mjs";
import { fileHash, launchers, sameBuild, selectedRuntime, vendor } from "./official.mjs";
import { preparation } from "./origin.mjs";
import { describeError, nodeDigest } from "./progress.mjs";
import { loadPublished, publication, publishedRuntime } from "./publication.mjs";
import { bindInputs, experiment } from "./qualification.mjs";
import { requireNotDeclined } from "./refusal.mjs";
import { repair } from "./repair.mjs";
import { selectedFiles } from "./selection.mjs";
import { prepareApps, reviewData, verifyHosts } from "./trial.mjs";
import { checkout, cleanController, git, head, mainRevision, matchesSource } from "./workspace.mjs";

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
        mainAtStart: mainRevision(root),
        node: process.version,
        nodeSha256: nodeDigest(),
        localePolicy,
        forceAgent: options["force-agent"] === true,
    });
    assert(process.versions.node.startsWith("24."), "Node.js 24 required");
    assert(options["reference-rpm"], "--reference-rpm FILE is required");
    record.referenceFile = resolve(options["reference-rpm"]);
    record.publication = publication(options);
    assert(
        !(options.discover && options["target-rpm"]),
        "choose either --discover or --target-rpm",
    );
    if (options["target-rpm"]) record.targetFile = resolve(options["target-rpm"]);
    if (options["target-sha256"] !== undefined) {
        assert(record.targetFile || options.discover, "a pinned digest requires a package");
        assert.match(options["target-sha256"], /^[a-f0-9]{64}$/);
        record.targetSha256 = options["target-sha256"];
    }
}

function prepare(run, temp, options) {
    const { record } = run;
    run.step("pin", () => {
        pin(record, options);
        record.invocation = invocation(run.dir, record, options);
        publish(join(run.dir, "invocation.json"), record.invocation);
    });
    if (options.discover) discover(run, temp);
    const official = run.step("rpm-verification", () => {
        record.official = vendor(record.referenceFile, record.targetFile);
        if (record.targetSha256)
            assert.equal(
                record.official.candidate.rpmSha256,
                record.targetSha256,
                "unexpected target RPM digest",
            );
        verifyFeed(run.dir, record);
        return record.official;
    });
    if (record.publication)
        record.published = run.step("published-identity", () =>
            loadPublished(record.publication, official, temp),
        );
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
            experiment(official, record.access);
            bindInputs(run.root, official);
            record.selection = selectedFiles(record.access.installed);
        });
    } catch (error) {
        if (!record.targetFile && canInspect(official, record.access)) {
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
    if (record.access.installed.status !== "not-installed")
        record.handoff = run.step("desktop-handoff", () => observeHandoff(record, temp));
    const context = { root, temp, product, tools, ...prepareApps(run, temp) };
    record.host = run.step("build-digests", () => verifyHosts(context, record));
    if (record.historical) build(run, tools, "controller");
    const roles = indexBoth(run, context);
    if (record.lab) save(join(run.dir, "admission.json"), reviewData(record, roles));
    return { ...context, roles };
}

function unchanged(run, context) {
    const { product, tools } = context;
    const { record } = run;
    assert(matchesSource(root, record), "controller checkout or main changed");
    for (const dir of new Set([root, product, tools])) git(dir, "diff", "--quiet", "HEAD", "--");
    assert.deepEqual(
        launchers(product, record.official),
        record.access,
        "launcher or installation changed",
    );
    assert.equal(verifyHosts(context, record), record.host);
}

async function evaluate(run, context, options) {
    const { product } = context;
    const reference = qualifyWindow(run, context, product, "before", "reference");
    const candidate = qualifyWindow(run, context, product, "before", "candidate");
    if (run.record.published?.status === "admitted") {
        const released = run.step("published-runtime", () =>
            publishedRuntime(run.record, context.temp),
        );
        qualifyWindow(run, context, released, "published", "candidate");
    }
    if (run.record.access.installed.status === "admitted") {
        const selected = run.step("selected-runtime", () => selectedRuntime(product, run.record));
        qualifyWindow(run, context, selected, "selected", "candidate");
    }
    assert(matchesSource(root, run.record), "controller checkout or main changed");
    return resolveSet(run, context, options, { reference, candidate });
}

async function resolveSet(run, context, options, windows) {
    const { tools, product } = context;
    plan(run.record);
    const compiler = await import(pathToFileURL(join(tools, "scripts/compatibility/adapter.mjs")));
    assessVariants(run, context, options, windows.reference, compiler);
    assert(matchesSource(root, run.record), "controller checkout or main changed");
    const next = plan(run.record);
    if (next === "prepare") {
        run.step("prepare-source", () => {
            run.record.preparation = preparation(context.root, run.record);
            run.record.taskId = run.record.preparation.taskId;
            requireNotDeclined(run.root, run.record);
        });
        return qualifyDelivery(run, context, product);
    }
    if (next !== "repair") {
        run.step("confirm-inputs", () => unchanged(run, context));
        return next;
    }
    assert(!sameBuild(run.record.official) || addsSupport(run.record), "same build is health-only");
    const fixed = repair(run, { ...context, compiler }, windows, options["retry-blocked"]);
    build(run, fixed, "verification");
    qualifyWindow(run, context, fixed, "after", "candidate");
    qualifyWindow(run, context, fixed, "after", "reference");
    repeatVariants(run, context, fixed, "after");
    return qualifyDelivery(run, context, fixed);
}

function qualifyDelivery(run, context, fixed) {
    run.command("typecheck", fixed, "npm", ["run", "typecheck"]);
    context.verifiedProduct = fixed;
    const current = verifyHosts(context, run.record);
    if (run.record.host === null) run.record.host = current;
    else assert.equal(current, run.record.host);
    const publish = packageCandidate(run, context, fixed);
    run.step("confirm-inputs", () => unchanged(run, context));
    run.record.candidate = run.step("hold-for-review", publish);
    return "pending";
}

function finish(run, temp, status, failure) {
    const errors = status === "blocked" ? [failure] : [];
    function cleanup(name, path) {
        try {
            run.step(name, () => rmSync(path, { recursive: true, force: true, maxRetries: 2 }));
        } catch (error) {
            errors.push(error);
        }
    }
    if (temp) cleanup("cleanup-workspace", temp);
    if (run.record.execution.ppid !== process.ppid) errors.push(Error("controller parent changed"));
    if (!errors.length) {
        let ledger;
        try {
            run.step("seal-qualification", () => {
                ledger = lockLedgers(run.root);
                verifyCatalog(run.root, { ...run.record, status }, ledger.protect);
                if (status === "pending") requireNotDeclined(run.root, run.record);
                const { referenceFile, targetFile, official, published } = run.record;
                assert.deepEqual(
                    vendor(referenceFile, targetFile),
                    official,
                    "RPM changed before sealing",
                );
                if (published)
                    assert.equal(
                        fileHash(published.archive),
                        published.sha256,
                        "published archive changed",
                    );
                assert(matchesSource(root, run.record), "source changed before sealing");
                assert.deepEqual(selectedFiles(run.record.access.installed), run.record.selection);
            });
        } catch (error) {
            errors.push(error);
        }
        try {
            if (!errors.length) return run.finish(status);
        } finally {
            ledger?.release();
        }
    }
    if (run.record.candidate) cleanup("revoke-delivery", join(run.dir, "delivery"));
    save(join(run.dir, "failure.log"), inspect(errors, { depth: 6, maxStringLength: 50000 }));
    return run.finish("blocked", errors.map((e) => e?.message ?? String(e)).join("；另有异常："));
}

export async function maintain(options, opened) {
    const run = begin(options["state-dir"]);
    run.record.supervised = Boolean(opened);
    opened?.(run.dir);
    console.error(`[maintenance] ${run.dir}`);
    let temp, status;
    try {
        temp = mkdtempSync(join(run.root, ".work-"));
        const context = prepare(run, temp, options);
        status = await evaluate(run, context, options);
        const proof = JSON.parse(
            JSON.stringify({ ...run.record, status, decision: decision(run.record, status) }),
        );
        run.step("audit-evidence", () => crossCheck(root, run.dir, proof));
        assert(
            matchesSource(root, run.record),
            "controller checkout or main changed during verification",
        );
        assert.deepEqual(selectedFiles(run.record.access.installed), run.record.selection);
    } catch (error) {
        const last = run.record.steps.at(-1);
        const step =
            run.record.steps.find((s) => s.status === "failed") ?? (last?.transient ? last : null);
        run.record.failedWindow = failedWindow(run.dir, step);
        run.record.primaryFailure = { step: step?.name ?? null, ...describeError(error) };
        return finish(run, temp, "blocked", error);
    }
    return finish(run, temp, status);
}
