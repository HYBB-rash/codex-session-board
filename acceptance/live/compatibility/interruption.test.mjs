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
