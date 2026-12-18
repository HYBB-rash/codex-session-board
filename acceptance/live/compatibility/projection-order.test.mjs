import assert from "node:assert/strict";
import { test } from "node:test";
import { materialize, prepareTask } from "../../../scripts/compatibility/adapter.mjs";
import { projection } from "../../../scripts/compatibility/expressions.mjs";
import { sample } from "./registry-fixture.mjs";

const command = (markers, names) =>
    `modeExports(modules, "registry", ${JSON.stringify(markers)}, ${JSON.stringify(names)}, true)`;
const bindings = { aP: "active", Zu: "backup", zf: "register" };
const commands = ["register:function", "lastIndexOf", "priority:"];

test("registry lookups canonicalize marker and export order without losing key/value checks", () => {
    const project = (code) => projection(code, "commands", sample(false), sample(true));
    const expected = project(command(commands, bindings));
    assert.equal(
        project(command(commands.toReversed(), { zf: "register", aP: "active", Zu: "backup" })),
        expected,
    );
    assert.throws(() => project(command(commands, { ...bindings, zf: "dispatch" })));
    assert.throws(() => project(command([...commands, commands[0]], bindings)));
});

test("permutations of previously rejected mode markers cannot produce a new source patch", () => {
    const mode = {
        id: "actor",
        source: 'function(e,t,n){var p=n("ref");let m=register(a,(s,{get:g})=>s.derived$(null,()=>g(p.a)===p.b?"work":"codex"));n.d(t,{},{l:m})}',
        shape: { l: "object" },
    };
    const preference = { id: "ref", shape: { a: "getter", b: "getter" } };
    const task = prepareTask(
        process.cwd(),
        { rpc: {}, candidate: {} },
        {
            reference: {
                status: "pass",
                factories: [{ ...mode, id: "previous" }, sample(true), preference],
            },
            candidate: {
                status: "mode-regression",
                state: { mode: null, commands: true, rows: ["ChatGPT Work", "Codex"] },
                factories: [mode, sample(false), preference],
            },
        },
    );
    const markers = ["derived$(", '?"work":"codex"', "{l:"];
    const apply = (terms) =>
        materialize(process.cwd(), task, [
            {
                path: "src/extensions/desktop/native-modules.ts",
                site: "mode",
                code: `modeExports(modules,"actor",${JSON.stringify(terms)},{lP:"l"},true)`,
            },
        ]);
    const original = apply(markers);
    assert.deepEqual(apply(markers.toReversed()), original);
    assert.notDeepEqual(apply(["register(", ...markers.slice(1)]), original);
});
