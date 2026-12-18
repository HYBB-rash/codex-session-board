import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as compiler from "../../../scripts/compatibility/adapter.mjs";
import { begin, save } from "../../../scripts/compatibility/evidence.mjs";
import { propose } from "../../../scripts/compatibility/repair.mjs";
import { checkout, git, head } from "../../../scripts/compatibility/workspace.mjs";

const path = "src/extensions/desktop/native-modules.ts";
const source = resolve(import.meta.dirname, "../../..");

function syntheticUpgrade() {
    const key = `e${randomBytes(4).toString("hex")}`;
    const id = `m${randomBytes(4).toString("hex")}`;
    const factory = (name) =>
        `function(e,t,n){let mode=sidebar.derived$(null,()=>prefs.isWork()?"work":"codex");n.d(t,{},{${name}:mode})}`;
    const state = { mode: "work", commands: true, rows: ["ChatGPT Work", "Codex", "Enhancer"] };
    const reference = {
        status: "pass",
        state,
        factories: [{ id, source: factory("lP"), shape: { lP: "object" } }],
    };
    const sample = { id, source: factory(key), shape: { [key]: "object" } };
    const candidate = {
        status: "mode-regression",
        state: { mode: null, commands: true, rows: state.rows.slice(0, 2) },
        factories: [sample],
    };
    return { windows: { reference, candidate }, sample, key };
}

async function binding(dir, { sample, key }) {
    const { sidebarMode } = await import(pathToFileURL(join(dir, path)).href);
    const atom = { value: "work" };
    const modules = Object.assign(() => assert.fail("unexpected factory execution"), {
        m: { [sample.id]: { toString: () => sample.source } },
        c: { [sample.id]: { id: sample.id, exports: { [key]: atom } } },
    });
    return sidebarMode(modules).lP === atom;
}

async function exercise(run, temp) {
    const { baseline } = run.record;
    const work = checkout(source, join(temp, "before"), baseline);
    const fixture = syntheticUpgrade();
    run.record.before = await binding(work.dir, fixture);
    assert.equal(run.record.before, false, "missing initial failure");
    const task = compiler.prepareTask(work.dir, { baseline, kind: "synthetic" }, fixture.windows);
    run.record.taskId = task.taskId;
    save(join(run.dir, "task.json"), task);
    const independent = propose(run, { root: source, temp, compiler }, task);
    assert.deepEqual(run.record.repair.files, [path]);
    run.record.after = await binding(independent, fixture);
    assert(run.record.after, "adapter still fails");
}

export async function probe(state) {
    const run = begin(state);
    const temp = mkdtempSync(join(run.root, ".probe-"));
    const { record } = run;
    record.scope = "synthetic";
    record.status = "blocked";
    try {
        assert.equal(git(source, "rev-parse", "--show-toplevel").toString(), `${source}\n`);
        record.baseline = head(source);
        await exercise(run, temp);
        record.status = "awaiting-verification";
    } catch (error) {
        record.failure = error.message;
        process.exitCode = 2;
    } finally {
        rmSync(temp, { recursive: true, force: true });
    }
    const file = join(run.dir, "probe.json");
    save(file, record);
    console.log(file);
}
