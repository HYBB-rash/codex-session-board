import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { begin, save } from "../../../scripts/compatibility/evidence.mjs";
import {
    adapterEdits,
    decline,
    requireNotDeclined,
} from "../../../scripts/compatibility/refusal.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";

const desktop = "src/extensions/desktop/native-modules.ts";
const header = `diff --git a/${desktop} b/${desktop}\nindex aaa..bbb 100644\n--- a/${desktop}\n+++ b/${desktop}\n`;
const hunk = (line, added) =>
    `@@ -${line},0 +${line},${added.length} @@\n${added.map((s) => `+${s}\n`).join("")}`;
const mode =
    'modeExports(modules, "actor", ["derived$(", \'?"work":"codex"\', "{l:"], { lP: "l" }, true) ??';
const reordered = `modeExports(modules,"actor",["{l:","derived$(",'?"work":"codex"'],{"lP":"l"},true) ??`;
const commands =
    'modeExports(modules,"registry",["call()","some","has"],{aP:"active", Zu:"backup", zf:"register"},true) ??';

function proposal(patch) {
    const taskId = sha256(`task:${patch}`);
    return {
        taskId,
        repair: {
            files: [desktop],
            taskId,
            patchSha256: sha256(patch),
            adapterEdits: adapterEdits(patch),
        },
    };
}

function refusal(t, patch) {
    const root = mkdtempSync(join(tmpdir(), "p1-fingerprint-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const run = begin(root);
    Object.assign(run.record, proposal(patch), {
        candidate: { path: "fixture", sha256: sha256("archive") },
    });
    run.step("fixture", () => {});
    save(join(run.dir, "repair.patch"), patch);
    run.finish("pending");
    decline(run.dir, sha256(readFileSync(join(run.dir, "report.json"))));
    return (other) => requireNotDeclined(root, proposal(other));
}

test("independent adapter edits in one file cannot obscure a refused hunk", (t) => {
    const original = `${header}@@ -4 +4 @@\n-oldMode\n+newMode\n`;
    const check = refusal(t, original);
    const second = "@@ -15 +15 @@\n-oldCommand\n+newCommand\n";
    assert.throws(() => check(original + second), /declined/);
    const joined = `${header}@@ -6,3 +6,3 @@\n-oldMode\n+newMode\n unchanged\n-oldCommand\n+newCommand\n`;
    assert.throws(() => check(joined), /declined/);
    check(header + second);
});

test("a refused lookup cannot reappear beside another site even in one Git hunk", (t) => {
    const check = refusal(t, header + hunk(4, [mode]));
    for (const patch of [
        hunk(4, [mode]) + hunk(90, [commands]),
        hunk(9, [commands, mode]),
        hunk(8, [reordered]),
        hunk(7, [reordered, commands]),
    ])
        assert.throws(() => check(header + patch), /declined/);
    check(header + hunk(4, [commands]));
    check(header + hunk(4, [mode.replace("actor", "different")]));
    check(header + hunk(4, [mode.replace("derived$(", "changed")]));
});

test("re-read formatted historical projections by role without vetoing an unchanged fallback", (t) => {
    const old = hunk(80, [
        "    modeExports(",
        "        modules,",
        '        "registry",',
        '        ["has", "call()", "some"],',
        '        { zf: "register", aP: "active", Zu: "backup" },',
        "        true,",
        "    ) ??",
    ]);
    const check = refusal(t, header + old);
    assert.throws(() => check(header + hunk(50, [commands])), /declined/);
    check(header + hunk(50, [commands.replace("active", "different")]));
    check(`${header}@@ -50 +50,2 @@\n+${mode}\n ${commands}\n`);
});

test("the legacy controller-supplied helper is not itself a rejected binding", (t) => {
    const world = header.replaceAll("native-modules", "world");
    const helper = hunk(60, ["function mappedExports(", "   modules: DesktopModules,", ") {}"]);
    const edit = (code) =>
        world + helper + hunk(92, [code.replace("modeExports", "mappedExports")]);
    const check = refusal(t, edit(mode));
    check(edit(commands));
    assert.throws(() => check(edit(reordered)), /declined/);
});

test("retain exact patch change hashes and do not parse quoted marker contents as code", () => {
    const text = mode.replace('"{l:"', JSON.stringify(commands));
    const current = adapterEdits(header + hunk(6, [text]));
    const changed = [`--- a/${desktop}`, `+++ b/${desktop}`, `+${text}`];
    assert(current.includes(sha256(JSON.stringify([desktop, changed]))));
    assert.equal(current.length, 2);
    assert(!adapterEdits(header + hunk(6, [commands])).some((id) => current.includes(id)));
    assert.throws(() => adapterEdits(header));
    assert.throws(() => adapterEdits(header.replace("+++ b/", "+++ b/outside/") + hunk(6, [text])));
});
