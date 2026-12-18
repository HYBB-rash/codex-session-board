import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { attempt, budget, verifyInvocation } from "./agent.mjs";
import { verifyCatalog } from "./catalog.mjs";
import { reproduce } from "./corroboration.mjs";
import { automatic, reviewedFiles } from "./enrollment.mjs";
import { json, privateDirectory, publish, save, verifyEvidence } from "./evidence.mjs";
import { lock } from "./lock.mjs";
import { expectedBuild, rpmFor } from "./qualification.mjs";
import { adapterEdits, isDeclined, requireNotDeclined } from "./refusal.mjs";
import { checkout, git, regular, review, sha256 } from "./workspace.mjs";

export function claim(run, task, retryBlocked) {
    assert(!run.release);
    assert.match(task.taskId, /^[a-f0-9]{64}$/);
    const location = privateDirectory(join(run.root, "tasks", task.taskId));
    const release = lock(location);
    try {
        const prior = inspectPrior(location, run, task, retryBlocked);
        if (!prior)
            run.release = () => {
                delete run.release;
                release();
            };
        return prior;
    } finally {
        if (!run.release) release();
    }
}

function inspectPrior(location, run, task, retryBlocked) {
    const file = join(location, "task.json");
    if (!existsSync(file)) publish(file, task);
    assert.deepEqual(json(file), task, "task identity changed");
    run.record.taskId = task.taskId;
    save(join(run.dir, "task.json"), task);
    let lastBlocked;
    for (let generation = 1; generation <= 100; generation++) {
        const owner = join(location, `owner-${generation}.json`);
        if (!existsSync(owner)) {
            assert(
                !lastBlocked || retryBlocked,
                `prior repair blocked: ${lastBlocked}; use --retry-blocked after resolving the cause`,
            );
            publish(owner, { run: basename(run.dir), lock: "flock-v1" });
            return;
        }
        const { run: id, lock } = json(owner);
        assert.match(id, /^\d+-[a-zA-Z0-9]+$/);
        const prior = join(run.root, "runs", id);
        if (!existsSync(join(prior, "report.json"))) {
            assert.equal(
                lock,
                "flock-v1",
                `repair running or incomplete: ${prior}; verify owner and use a fresh --state-dir`,
            );
            assert.deepEqual(json(join(prior, "task.json")), task);
            run.record.interrupted ??= [];
            run.record.interrupted.push(id);
            lastBlocked = prior;
            continue;
        }
        const report = verifyEvidence(prior);
        assert.equal(report.schemaVersion, 4, "unknown owner proof schema");
        assert.equal(report.taskId, task.taskId);
        if (report.status === "blocked") {
            lastBlocked = prior;
            continue;
        }
        if (isDeclined(run.root, report)) {
            lastBlocked = `declined proposal: ${prior}`;
            continue;
        }
        return reuse(prior, report, task, id);
    }
    throw Error("retry limit reached");
}

function reuse(prior, report, task, id) {
    assert.equal(report.status, "pending");
    const { repair } = report;
    assert.equal(repair.taskId, task.taskId);
    assert.deepEqual(json(join(prior, "task.json")), task);
    if (automatic(task)) {
        assert.equal(report.agentCalls, 0);
        assert.equal(repair.method, "verified-profile");
        return { reused: id, expectedPatch: repair.patchSha256 };
    }
    assert.match(repair.agent, /^agent-[12]$/);
    const folder = join(prior, repair.agent);
    const inspected = verifyInvocation(folder, task, repair.nonce);
    assert.equal(inspected.receipt.eventsSha256, repair.eventsSha256);
    return {
        ...inspected,
        agent: repair.agent,
        reused: id,
        expectedPatch: repair.patchSha256,
    };
}

function invoke(run, context, task, prior) {
    if (automatic(task)) {
        const work = checkout(context.root, join(context.temp, "profile"), run.record.baseline);
        return {
            work,
            ...prior,
            answer: { edits: [], reason: "Verified RPM and renderer profile only" },
        };
    }
    for (let index = 1; index <= budget.attempts; index++) {
        const agent = prior?.agent ?? `agent-${index}`;
        const work = checkout(context.root, join(context.temp, agent), run.record.baseline);
        if (prior) return { work, ...prior };
        const output = join(run.dir, agent);
        const outcome = run.step(agent, (stage) => {
            const result = attempt(
                work,
                task,
                output,
                () => {
                    run.record.agentCalls++;
                },
                ({ exitCode, signal, overloaded, timedOut }) =>
                    Object.assign(stage, { exitCode, signal, overloaded, timedOut }),
            );
            stage.transient = result.retry;
            if (!result.retry) stage.usage = result.usage;
            return result;
        });
        if (!outcome.retry) return { work, agent, ...outcome };
    }
    throw Error("维修 Agent 超时或服务过载，已耗尽重试预算");
}

function apply(compiler, task, proposal) {
    const { work, answer } = proposal;
    review(work, {});
    const files = compiler.materialize(work.dir, task, answer.edits);
    for (const [path, text] of Object.entries(files)) {
        const file = join(work.dir, path);
        regular(file);
        writeFileSync(file, text);
    }
    const patch = review(work, files);
    assert(patch.length);
    if (proposal.reused) assert.equal(sha256(patch), proposal.expectedPatch);
    return patch;
}

function independentlyApply(run, context, proposal, task, file, patch) {
    const { baseline } = run.record;
    const work = checkout(context.root, join(context.temp, "verification"), baseline);
    const files = context.compiler.materialize(work.dir, task, proposal.answer.edits);
    git(work.dir, "apply", "--check", file);
    git(work.dir, "apply", file);
    const actual = review(work, files);
    assert(actual.equals(patch), "independent replay mismatch");
    git(work.dir, "diff", "--check");
    const paths = reviewedFiles(task);
    assert.deepEqual(Object.keys(files).sort(), paths.toSorted());
    git(work.dir, "add", "--", ...paths);
    const tree = git(work.dir, "write-tree").toString().trim();
    const { agent, receipt, thread, usage, answer, reused } = proposal;
    run.record.repair = {
        taskId: task.taskId,
        agent,
        nonce: receipt?.nonce,
        thread,
        usage,
        reused,
        eventsSha256: receipt?.eventsSha256,
        reason: answer.reason,
        tree,
        patchSha256: sha256(patch),
        adapterEdits: adapterEdits(patch),
        files: paths,
        method: automatic(task) ? "verified-profile" : "codex",
    };
    requireNotDeclined(run.root, run.record);
    if (run.record.collection) verifyCatalog(run.root, run.record);
    return work.dir;
}

function trialInput(lab, access) {
    return lab
        ? {
              mode: lab.mode,
              verified: lab.verified,
              owner: lab.owner,
              inventorySha256: lab.inventorySha256,
              launcherGranted: lab.launcherGranted,
              needsProfile: access.status === "launcher-blocked",
          }
        : null;
}

export function taskInputs(record, roles) {
    const side = (key) => {
        const { renderer, ...bindings } = roles[key];
        return {
            ...expectedBuild(record, key),
            renderer,
            rpm: rpmFor(record, key).headerSha256,
            payload: rpmFor(record, key).payloadSha256,
            packageSha256: rpmFor(record, key).rpmSha256 ?? null,
            locators: Object.fromEntries(
                Object.entries(bindings).map(([name, { id, entry, start, end, sha256 }]) => [
                    name,
                    { id, entry, start, end, sha256 },
                ]),
            ),
        };
    };
    return {
        baseline: record.baseline,
        controller: record.controller,
        mainAtStart: record.mainAtStart ?? null,
        version: record.version,
        forceAgent: record.forceAgent === true,
        budget,
        reference: side("reference"),
        candidate: side("candidate"),
        installed: record.access.installed.release ?? null,
        published: record.published?.sha256 ?? null,
        counts: record.scan.counts,
        rpc: record.rpc ?? null,
        trial: trialInput(record.lab, record.access.candidate),
        additional: Object.entries(record.variants ?? {}).map(([key, variant]) => ({
            key,
            reference: side("reference"),
            candidate: side(key),
            trial: trialInput(variant.lab, variant.access),
            rpc: { reference: record.rpc.reference, candidate: variant.rpc },
            counts: variant.counts,
            observed: record.windows[`before-${key}`].status,
        })),
        node: record.node,
    };
}

export function repair(run, context, windows, retryBlocked) {
    const { compiler, product } = context;
    const task = run.step("diagnose-regression", () =>
        compiler.prepareTask(product, taskInputs(run.record, context.roles), windows),
    );
    if (!automatic(task))
        run.record.bindingReplay = run.step("corroborate-adapter", () =>
            reproduce(product, task, run.record.historical),
        );
    const prior = run.step("claim-task", () => claim(run, task, retryBlocked));
    return propose(run, context, task, prior);
}

export function propose(run, context, task, prior) {
    assert.equal(run.record.taskId, task.taskId, "unregistered repair task");
    const { compiler } = context;
    const proposal = invoke(run, context, task, prior);
    const file = join(run.dir, "repair.patch");
    const patch = run.step("audit-edits", () => apply(compiler, task, proposal));
    save(file, patch);
    return run.step("clean-patch-replay", () =>
        independentlyApply(run, context, proposal, task, file, patch),
    );
}
