import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { begin, json } from "../../../scripts/compatibility/evidence.mjs";
import { claim } from "../../../scripts/compatibility/repair.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";

const task = { taskId: sha256("interrupted"), sites: {} };

function crash(t) {
    const root = mkdtempSync(join(tmpdir(), "owner test 中文-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const child = spawnSync(
        process.execPath,
        [
            "--input-type=module",
            "-e",
            `
        import {begin,save} from "./scripts/compatibility/evidence.mjs";
        import {claim} from "./scripts/compatibility/repair.mjs";
        const run=begin(process.argv[1]);
        claim(run,JSON.parse(process.argv[2]),false);
        save(run.dir+"/summary.md","incomplete");
        process.kill(process.pid,"SIGKILL");
    `,
            root,
            JSON.stringify(task),
        ],
        { encoding: "utf8", timeout: 5000 },
    );
    assert.equal(child.signal, "SIGKILL", child.stderr);
    const path = join(root, "tasks", task.taskId);
    const owner = join(path, "owner-1.json");
    return { root, path, owner, first: join(root, "runs", json(owner).run) };
}

test("retry only after a dead owner: do not promote its abandoned summary or steal a live lease", (t) => {
    const { root, path, first } = crash(t);
    assert.throws(() => claim(begin(root), task, false), /retry-blocked/);
    const retry = begin(root);
    claim(retry, task, true);
    assert.equal(join(root, "runs", json(join(path, "owner-2.json")).run), retry.dir);
    assert.throws(() => claim(begin(root), task, true), /running or incomplete/);
    assert(!existsSync(join(first, "report.json")));
    assert.equal(readFileSync(join(first, "summary.md"), "utf8"), "incomplete");
    retry.finish("blocked", "rejected");
    assert.throws(() => claim(begin(root), task, false), /retry-blocked/);
});

test("an unrecognized owner or broken terminal record never grants permission to restart", (t) => {
    const { root, owner, first } = crash(t);
    const bytes = readFileSync(owner);
    writeFileSync(owner, JSON.stringify({ run: json(owner).run }));
    assert.throws(() => claim(begin(root), task, true), /incomplete/);
    writeFileSync(owner, bytes);
    writeFileSync(join(first, "report.json"), "{");
    assert.throws(() => claim(begin(root), task, true));
});

test("a killed controller leaves a durable last stage, not a reusable terminal diagnosis", async (t) => {
    const state = mkdtempSync(join(tmpdir(), "interrupted-step-"));
    t.after(() => rmSync(state, { recursive: true, force: true }));
    const child = spawnSync(
        process.execPath,
        [
            "--input-type=module",
            "-e",
            `
        import {begin} from "./scripts/compatibility/evidence.mjs";
        const run=begin(process.argv[1]);
        console.log(run.dir);
        run.step("pin",()=>{});
        run.step("private-rpm",()=>process.kill(process.pid,"SIGTERM"));
    `,
            state,
        ],
        { encoding: "utf8", timeout: 5000 },
    );
    assert.equal(child.signal, "SIGTERM");
    const dir = child.stdout.trim();
    assert(!existsSync(join(dir, "report.json")));
    const file = join(dir, "progress.jsonl");
    assert(existsSync(file));
    const { progress } = await import("../../../scripts/compatibility/progress.mjs");
    const stopped = progress(dir);
    assert.equal(stopped.active, false);
    assert.deepEqual(stopped.last, { ...stopped.last, event: "start", name: "private-rpm" });
    assert.equal(stopped.completed, 1);
    writeFileSync(file, `${readFileSync(file, "utf8")}{`);
    assert.equal(progress(dir).truncated, true);
});

test("first cause and failing cleanup are distinct receipts, not competing guesses", async (t) => {
    const root = mkdtempSync(join(tmpdir(), "causes-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const run = begin(root);
    for (const name of ["baseline-build", "cleanup-workspace"]) {
        assert.throws(() =>
            run.step(name, () => {
                throw Object.assign(new Error(name), { code: "EIO" });
            }),
        );
    }
    run.finish("blocked", "build and cleanup");
    const { verifyEvidence } = await import("../../../scripts/compatibility/evidence.mjs");
    const report = verifyEvidence(run.dir);
    assert.deepEqual(
        report.steps.map((row) => row.error.code),
        ["EIO", "EIO"],
    );
    const { verifyProgress } = await import("../../../scripts/compatibility/progress.mjs");
    verifyProgress(run.dir, report);
    report.steps.reverse();
    assert.throws(() => verifyProgress(run.dir, report), /progress/);
});
