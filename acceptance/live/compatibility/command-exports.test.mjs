import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareTask } from "../../../scripts/compatibility/adapter.mjs";
import { projection } from "../../../scripts/compatibility/expressions.mjs";
import { functions, sample } from "./registry-fixture.mjs";

const code =
    'modeExports(modules,"registry",["register:function","lastIndexOf","priority:"],{aP:"active",Zu:"backup",zf:"register"},true)';
const project = (edits = {}, text = code) =>
    projection(text, "commands", sample(false, edits), sample(true));

test("the shortcut and dispatch exports have the same arity as registration; never call them to find out", () => {
    assert.match(project(), /register/);
    for (const key of ["shortcut", "dispatch"])
        assert.throws(() => project({}, code.replace('"register"', JSON.stringify(key))));
});

test("ambiguous registration or changed effects must stop before replay", () => {
    assert.throws(() => project({ second: functions.register }));
    assert.throws(() =>
        project({ register: functions.register.replace("a.push", "act(),a.push") }),
    );
    assert.throws(() => project({ active: functions.active.replace("===!0", "===!1") }));
    assert.throws(() => project({ active: functions.active.replace("m.get", "fallback.get") }));
    assert.throws(() => project({ backup: functions.backup.replace(".has", ".delete") }));
});

test("a second object export is not evidence of a unique selection atom", () => {
    const sample = {
        id: "mode",
        shape: { atom: "object", decoy: "object" },
        source: "productMode getRole codex",
    };
    const input = 'modeExports(modules,"mode",["productMode","getRole","codex"],{lP:"atom"},true)';
    assert.throws(() => projection(input, "mode", sample, { id: "prior" }));
});

test("a missing command binding requires matching registration semantics before invoking Codex", () => {
    const inputs = { rpc: {}, candidate: {} };
    const task = (overrides) =>
        prepareTask(process.cwd(), inputs, {
            reference: { status: "pass", factories: [{}, sample(true)] },
            candidate: {
                status: "mode-regression",
                state: {
                    mode: "work",
                    commands: false,
                    rows: ["ChatGPT Work", "Codex", "Enhancer"],
                },
                factories: [{}, sample(false, overrides)],
            },
        });
    assert.deepEqual(Object.keys(task().sites), ["commands"]);
    assert.throws(() => task({ second: functions.register }));
    assert.throws(() => task({ backup: functions.backup.replace(".has", ".delete") }));
    assert.throws(() => task({ active: functions.active.replace("===!0", "===!1") }));
});
