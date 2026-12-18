import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { begin } from "../../../scripts/compatibility/evidence.mjs";
import { repair } from "../../../scripts/compatibility/repair.mjs";

const path = "src/extensions/desktop/native-modules.ts";
function source(t) {
    const root = mkdtempSync(join(tmpdir(), "binding-fixture-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(
        join(root, path),
        `
        export function sidebarMode(loader){ return {lP:loader.c.pasN?.exports.l}; }
        export function modeCommands(loader){
            if (!loader.m.q3HK.toString().includes("Z:function")) return {};
            const {a,Z,z}=loader.c.q3HK.exports;
            return {aP:a,Zu:Z,zf:z};
        }
    `,
    );
    return root;
}
const mode = {
    id: "pasN",
    source: '"qixt" derived$( ?"work":"codex" {l:',
    shape: { l: "object" },
};
const registry = {
    id: "q3HK",
    source: 'chat-search-command-menu "keyboard_shortcut" isActive: lastIndexOf( Z:function z:function a:function',
    shape: { a: 2, Z: 1, z: 3 },
};
function proposal(site, broken = site) {
    const candidate = structuredClone([mode, registry]);
    if (broken === "mode") candidate[0].id = "changed";
    if (broken === "commands")
        candidate[1].source = candidate[1].source.replace("Z:function", "Z : function");
    return {
        sites: { [site]: { path } },
        loaded: { reference: [mode, registry], candidate },
        allowedFiles: [path],
    };
}

test("a probe contradicting the working baseline never claims a task or invokes an Agent", (t) => {
    const root = mkdtempSync(join(tmpdir(), "mismatch-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const run = begin(root);
    const rpm = { version: "26.1.1", headerSha256: "a".repeat(64) };
    Object.assign(run.record, {
        official: { reference: rpm, candidate: rpm },
        access: { installed: {}, reference: { expected: rpm }, candidate: { expected: rpm } },
        scan: { counts: {} },
    });
    const compiler = { prepareTask: () => proposal("commands", "none") };
    const context = { compiler, product: source(t), roles: { reference: {}, candidate: {} } };
    assert.throws(() => repair(run, context, {}, false), /probe and adapter disagree/);
    assert.equal(run.record.agentCalls, 0);
    assert(!run.record.steps.some((s) => s.name === "claim-task"));
    assert(!run.record.repair);
});

test("replay the unchanged product against inert, authenticated factory descriptors, not factory code", async (t) => {
    const root = source(t);
    const { reproduce } = await import("../../../scripts/compatibility/corroboration.mjs");
    for (const site of ["mode", "commands"]) {
        const task = proposal(site);
        task.loaded.candidate[1].source += '; throw Error("never execute this")';
        assert.deepEqual(reproduce(root, task, false), {
            [site]: { reference: true, candidate: false },
        });
        task.loaded.reference = task.loaded.candidate;
        assert.throws(() => reproduce(root, task, false), /probe and adapter disagree/);
        assert.throws(
            () => reproduce(root, proposal(site, "unrelated"), false),
            /probe and adapter disagree/,
        );
    }
});
