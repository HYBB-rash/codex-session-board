import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { materialize, prepareTask } from "../../../scripts/compatibility/adapter.mjs";

const path = "src/extensions/desktop/native-modules.ts";
const clients = {
    reference: { status: "pass", factories: [{ id: "test", source: "before" }] },
    candidate: {
        status: "mode-regression",
        state: { mode: null, commands: true },
        factories: [{ id: "test", source: "one two three", shape: { native: "object" } }],
    },
};
const inputs = { candidate: { version: "26.1.2" } };
const task = prepareTask(process.cwd(), inputs, clients);
const edit = {
    site: "mode",
    path,
    code: 'mappedExports(modules,"test",["one","two","three"],{lP:"native"},true)',
};

test("scope comes only from failed bindings and preserves unrelated functions and the prior lookup", () => {
    assert.deepEqual(task.allowedFiles, [path]);
    assert.deepEqual(Object.keys(task.sites), ["mode"]);
    const before = readFileSync(path, "utf8");
    const source = materialize(process.cwd(), task, [edit])[path];
    const position = source.indexOf('mappedExports(modules, "test"');
    assert(position > 0);
    assert.equal(
        source.split("export function sidebarMode")[0],
        before.split("export function sidebarMode")[0],
    );
    assert.equal(
        source.split("export function modeCommands")[1],
        before.split("export function modeCommands")[1],
    );
    assert(source.includes('lP: "native"'));
    assert(source.includes("sidebarProductModeAccountKey:"));
});

test("no task from reference failure, unconfirmed symptom or a passing upgrade", () => {
    for (const status of ["pass", "unavailable", "unknown"])
        assert.throws(() =>
            prepareTask(process.cwd(), inputs, {
                ...clients,
                candidate: { ...clients.candidate, status },
            }),
        );
    assert.throws(() =>
        prepareTask(process.cwd(), inputs, {
            ...clients,
            reference: { status: "mode-regression" },
        }),
    );
});

test("refuse test changes, a cross-site write, no edits or a forged file list before any formatting", () => {
    for (const changes of [
        [],
        [edit, edit],
        [{ ...edit, site: "sidebar" }],
        ...[
            "src/runtime/sidebar-tasks.ts",
            "scripts/test.mjs",
            "acceptance/live/compatibility/window.mjs",
            "../world.ts",
            "src/extensions/desktop/native-modules.test.ts",
        ].map((path) => [{ ...edit, path }]),
    ])
        assert.throws(() => materialize(process.cwd(), task, changes));
});
