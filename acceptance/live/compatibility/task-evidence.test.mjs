import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyTaskEvidence } from "../../../scripts/compatibility/audit.mjs";
import { taskInputs } from "../../../scripts/compatibility/repair.mjs";

const record = {
    baseline: "base",
    controller: "checked",
    node: "v24.1.0",
    version: "1.0.0",
    access: {
        reference: { expected: { version: "1" } },
        candidate: { expected: { version: "2" } },
        installed: { release: "active" },
    },
    official: {
        reference: { headerSha256: "a", payloadSha256: "b" },
        candidate: { headerSha256: "c", payloadSha256: "d" },
    },
    scan: { counts: { changed: 6 } },
};
const roles = {
    reference: {
        renderer: "old",
        mode: { id: "abc", entry: "legacy", start: 0, end: 10, sha256: "old" },
    },
    candidate: {
        renderer: "new",
        mode: { id: "def", entry: "target", start: 1, end: 9, sha256: "new" },
    },
};
const before = {
    reference: { state: { mode: "work", commands: true }, factories: [{ id: "abc" }] },
    candidate: { state: { mode: null, commands: true }, factories: [{ id: "def" }] },
};
const path = "src/extensions/desktop/native-modules.ts";
const task = {
    inputs: taskInputs(record, roles),
    expected: before.reference.state,
    observed: before.candidate.state,
    loaded: { reference: before.reference.factories, candidate: before.candidate.factories },
    sites: { mode: { path } },
    allowedFiles: [path],
};
const edits = [{ site: "mode", path, code: "proposal" }];
test("bind the Agent request to both validated windows, exact official pair, deployed release and scan", () => {
    const verify = (task) => verifyTaskEvidence(task, record, roles, before, edits);
    verify(task);
    for (const mutate of [
        (x) => {
            x.inputs.node = "v24.2.0";
        },
        (x) => {
            x.inputs.reference.renderer = "new";
        },
        (x) => {
            x.inputs.candidate.payload = "other";
        },
        (x) => {
            x.inputs.candidate.locators.mode.id = "abc";
        },
        (x) => {
            x.inputs.installed = "changed";
        },
        (x) => {
            x.inputs.counts.changed = 0;
        },
        (x) => {
            x.observed.mode = "work";
        },
        (x) => {
            x.expected.commands = false;
        },
        (x) => {
            x.loaded.candidate = x.loaded.reference;
        },
        (x) => {
            x.sites.mode.path = "scripts/test.mjs";
        },
    ]) {
        const changed = structuredClone(task);
        mutate(changed);
        assert.throws(() => verify(changed));
    }
});
test("a valid CLI envelope cannot stand in for unrelated, repeated or omitted edit sites", () => {
    for (const changed of [
        [],
        [...edits, ...edits],
        [{ ...edits[0], path: "scripts/test.mjs" }],
        [{ ...edits[0], site: "commands" }],
    ])
        assert.throws(() => verifyTaskEvidence(task, record, roles, before, changed));
});
