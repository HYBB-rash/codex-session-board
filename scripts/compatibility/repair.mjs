import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { attempt, budget, inspectAgent } from "./agent.mjs";
import { json, privateDirectory, save, verifyEvidence } from "./evidence.mjs";
import { checkout, git, regular, review, sha256 } from "./workspace.mjs";

export function claim(run, task, retryBlocked) {
    const location = privateDirectory(join(run.root, "tasks", task.taskId));
    const file = join(location, "task.json");
    if (!existsSync(file)) save(file, task);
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
            save(owner, { run: basename(run.dir) });
            return;
        }
        const id = json(owner).run;
        assert.match(id, /^\d+-[a-zA-Z0-9]+$/);
        const prior = join(run.root, "runs", id);
        assert(existsSync(join(prior, "report.json")), `repair running or incomplete: ${prior}`);
        const report = verifyEvidence(prior);
        assert.equal(report.taskId, task.taskId);
        if (report.status === "blocked") {
            lastBlocked = prior;
            continue;
        }
        assert.equal(report.status, "pending");
        const { repair } = report;
        assert.equal(repair.taskId, task.taskId);
        assert.deepEqual(json(join(prior, "task.json")), task);
        assert.match(repair.agent, /^agent-[12]$/);
        const folder = join(prior, repair.agent);
        const receipt = json(join(folder, "receipt.json"));
        const events = readFileSync(join(folder, "events.jsonl"), "utf8");
        const inspected = inspectAgent(receipt, events, task.taskId, repair.nonce);
        return {
            ...inspected,
            receipt,
            agent: repair.agent,
            reused: id,
            expectedPatch: repair.patchSha256,
        };
    }
    throw Error("retry limit reached");
}

function invoke(run, context, task, prior) {
    for (let index = 1; index <= budget.attempts; index++) {
        const agent = prior?.agent ?? `agent-${index}`;
        const work = checkout(context.root, join(context.temp, agent), run.record.baseline);
        if (prior) return { work, ...prior };
        const output = join(run.dir, agent);
        run.record.agentCalls++;
        const outcome = run.step(agent, (stage) => {
            const result = attempt(work, task, output);
            stage.exitCode = result.receipt.exitCode;
            stage.transient = result.retry;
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
    git(work.dir, "add", "--", ...task.allowedFiles);
    const tree = git(work.dir, "write-tree").toString().trim();
    const { agent, receipt, thread, usage, answer, reused } = proposal;
    run.record.repair = {
        taskId: task.taskId,
        agent,
        nonce: receipt.nonce,
        thread,
        usage,
        reused,
        eventsSha256: receipt.eventsSha256,
        reason: answer.reason,
        tree,
        patchSha256: sha256(patch),
        files: task.allowedFiles,
    };
    return work.dir;
}

function inputs({ record }, { roles }) {
    const side = (key) => {
        const { renderer, ...bindings } = roles[key];
        return {
            ...record.access[key].expected,
            renderer,
            rpm: record.official[key].headerSha256,
            payload: record.official[key].payloadSha256,
            packageSha256: record.official[key].rpmSha256 ?? null,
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
        version: record.version,
        budget,
        reference: side("reference"),
        candidate: side("candidate"),
        installed: record.access.installed.release ?? null,
        counts: record.scan.counts,
        node: process.version,
    };
}

export function repair(run, context, windows, retryBlocked) {
    const { compiler, product } = context;
    const task = run.step("diagnose-regression", () =>
        compiler.prepareTask(product, inputs(run, context), windows),
    );
    const prior = run.step("claim-task", () => claim(run, task, retryBlocked));
    return propose(run, context, task, prior);
}

export function propose(run, context, task, prior) {
    const { compiler } = context;
    const proposal = invoke(run, context, task, prior);
    const file = join(run.dir, "repair.patch");
    const patch = run.step("audit-edits", () => apply(compiler, task, proposal));
    save(file, patch);
    return run.step("clean-patch-replay", () =>
        independentlyApply(run, context, proposal, task, file, patch),
    );
}
