import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { materialize, prepareTask } from "../../../scripts/compatibility/adapter.mjs";
import {
    automatic,
    profilesFile,
    reviewedFiles,
} from "../../../scripts/compatibility/enrollment.mjs";
import { sample } from "./registry-fixture.mjs";

const hash = "f".repeat(64);
const inputs = {
    reference: { renderer: "webview/assets/previous.js" },
    candidate: {
        version: "26.1.2",
        renderer: "webview/assets/other-05.38c.js",
        rpm: hash,
        payload: hash,
        packageSha256: hash,
        rendererSha256: hash,
        binarySha256: hash,
        backendSha256: hash,
        launcherSha256: hash,
        archiveSha256: hash,
    },
    trial: {
        mode: "private-rpm-root",
        verified: true,
        owner: "chatgpt-26.1.2-1.x86_64",
        inventorySha256: hash,
        launcherGranted: false,
        needsProfile: true,
    },
    rpc: { candidate: { kind: "scoped-client" } },
};
const selection = {
    source: 'function(e,t,n){var p=n("ref");let m=register(a,(s,{get:g})=>s.derived$(null,()=>g(p.a)===p.b?"work":"codex"));n.d(t,{},{l:m})}',
    shape: { l: "object" },
};
const preference = { id: "ref", shape: { a: "getter", b: "getter" } };
const windows = {
    reference: { status: "pass", factories: [selection, sample(true), preference] },
    candidate: {
        status: "menu-regression",
        factories: [selection, sample(false), preference],
        state: { mode: "work", commands: true, rows: ["ChatGPT Work", "Codex"] },
    },
};
const prepare = (evidence) => prepareTask(process.cwd(), evidence, windows);
test("a verified new renderer and intact mode contract require no Agent authority", () => {
    const task = prepare(inputs);
    assert(automatic(task));
    assert.deepEqual(task.allowedFiles, []);
    assert.deepEqual(reviewedFiles(task), [profilesFile]);
    const files = materialize(process.cwd(), task, []);
    assert.deepEqual(Object.keys(files), [profilesFile]);
    const original = readFileSync(profilesFile, "utf8");
    assert(files[profilesFile].startsWith(original.slice(0, -3)));
    assert(files[profilesFile].includes('renderer: "/assets/other-05.38c.js"'));
    assert.throws(() =>
        materialize(process.cwd(), task, [{ path: profilesFile, site: "profile", code: "false" }]),
    );
    assert.throws(() => reviewedFiles({ ...task, allowedFiles: [profilesFile] }));
});
test("no admission change from ambiguous behavior, legacy connections, a reused path or untrusted data", () => {
    for (const change of [
        (x) => {
            delete x.trial;
        },
        (x) => {
            x.trial.verified = false;
        },
        (x) => {
            x.rpc.candidate.kind = "host";
        },
        (x) => {
            x.trial.owner = "something";
        },
        (x) => {
            x.candidate.renderer = x.reference.renderer;
        },
        (x) => {
            x.candidate.rpm = null;
        },
        (x) => {
            x.candidate.renderer = "webview/assets/a/../b.js";
        },
        (x) => {
            x.candidate.renderer = 'webview/assets/file.js";x()';
        },
        (x) => {
            x.candidate.renderer = "webview/assets/file.js?other";
        },
    ]) {
        const evidence = structuredClone(inputs);
        change(evidence);
        assert.throws(() => prepare(evidence));
    }
});

test("a missing registry cannot claim a data-only repair or menu edits on a known release", () => {
    const both = structuredClone(windows);
    both.candidate.status = "menu-commands-regression";
    both.candidate.state.commands = false;
    assert.throws(
        () => prepareTask(process.cwd(), { ...inputs, trial: null }, both),
        /known renderer/,
    );
    both.candidate.status = "menu-regression";
    assert.throws(() => prepareTask(process.cwd(), inputs, both));
});

test("observed menu loss cannot authorize a changed mode predicate or a conflicting command effect", () => {
    const changed = structuredClone(windows);
    const mode = changed.candidate.factories[0];
    mode.source = mode.source.replace("===p.b", "!==p.b");
    assert.throws(() => prepareTask(process.cwd(), inputs, changed), /predicate/);
    const conflict = structuredClone(windows);
    const registry = conflict.candidate.factories[1];
    registry.source = registry.source.replace("===!0", "===!1");
    assert.throws(() => prepareTask(process.cwd(), inputs, conflict), /changed registry/);
    const task = prepare(inputs);
    task.loaded.candidate = conflict.candidate.factories;
    assert.throws(() => materialize(process.cwd(), task, []), /changed registry/);
});
