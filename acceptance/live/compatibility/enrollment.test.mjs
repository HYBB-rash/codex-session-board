import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { materialize, prepareTask } from "../../../scripts/compatibility/adapter.mjs";
import {
    automatic,
    profileChange,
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

test("the same verified renderer can gain an RPM identity only after independent successful behavior", () => {
    const backendOnly = structuredClone(inputs);
    backendOnly.reference.renderer = inputs.candidate.renderer;
    backendOnly.reference.rendererSha256 = hash;
    backendOnly.rpc.reference = structuredClone(backendOnly.rpc.candidate);
    assert.throws(() => prepare(backendOnly), /known renderer/);
    const observed = structuredClone(windows);
    const state = { rows: ["ChatGPT Work", "Codex", "Enhancer"], mode: "work", commands: true };
    observed.reference.state = state;
    Object.assign(observed.candidate, { status: "pass", state, continuity: { draft: true } });
    const task = prepareTask(process.cwd(), backendOnly, observed);
    assert(automatic(task));
    assert.deepEqual(task.sites, {});
    const delta = materialize(process.cwd(), task, []);
    assert.deepEqual(Object.keys(delta), [profilesFile]);
    assert(delta[profilesFile].includes(`version: "${inputs.candidate.version}"`));
    const drift = structuredClone(backendOnly);
    drift.rpc.candidate.kind = "host";
    assert.throws(() => prepareTask(process.cwd(), drift, observed), /different RPC/);
    drift.rpc.candidate.kind = "scoped-client";
    drift.candidate.rendererSha256 = "b".repeat(64);
    assert.throws(() => prepareTask(process.cwd(), drift, observed), /path\/digest/);
});

test("rebuild a deterministic union rather than stacking conflicting patches or replacing approved rows", (t) => {
    const root = mkdtempSync(join(tmpdir(), "profile-union-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const file = join(root, profilesFile);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "export const fedoraProfiles: readonly FedoraProfile[] = [];\n");
    const b = structuredClone(inputs);
    const c = structuredClone(inputs);
    c.candidate.version = "26.1.10";
    c.candidate.rpm = "c".repeat(64);
    c.candidate.backendSha256 = "1".repeat(64);
    c.trial.owner = "chatgpt-26.1.10-1.x86_64";
    const union = (first, ...rest) => profileChange(root, { ...first, additional: rest });
    const both = union(c, b, b);
    assert.deepEqual(both, union(b, c));
    const result = both[profilesFile];
    assert.equal(result.match(/version:/g).length, 2);
    assert(result.indexOf("26.1.2") < result.indexOf("26.1.10"));
    const alias = structuredClone(c);
    alias.candidate.rendererSha256 = "d".repeat(64);
    assert.throws(() => union(b, alias), /conflicting renderer/);
    writeFileSync(file, union(b)[profilesFile]);
    assert.deepEqual(union(c), both);
    assert.deepEqual(union(b), {});
    const swapped = structuredClone(b);
    swapped.candidate.backendSha256 = "3".repeat(64);
    assert.throws(() => union(swapped), /conflicting version/);
    writeFileSync(file, union(c)[profilesFile]);
    assert.deepEqual(union(c, b), {});
    writeFileSync(file, result.replace("version:", "unknown:"));
    assert.throws(() => union(c), /profile|deep-equal/);
});

test("a host-style binding is metadata-only exclusively on an exact, known host webview with unchanged live semantics", async () => {
    const { fedoraBase } = await import("../../../src/extensions/desktop/fedora-renderers.ts");
    const previous = fedoraBase["26.1209.21633"];
    const entry = structuredClone(inputs);
    entry.candidate.renderer = "webview" + previous.renderer;
    entry.candidate.rendererSha256 = previous.rendererSha256;
    entry.rpc.candidate.kind = "host";
    const observed = structuredClone(windows);
    const state = { rows: ["ChatGPT Work", "Codex", "Enhancer"], mode: "work", commands: true };
    observed.reference.state = state;
    Object.assign(observed.candidate, { status: "pass", state, continuity: { draft: true } });
    const oldSelector =
        'function(e,t,n){var p=n("ref");let m=register(a,({get:g})=>{if(blocked)return"work";return g(p.a)===p.b?"work":"codex"});n.d(t,{},{lP:m})}';
    const mode = observed.candidate.factories[0];
    Object.assign(mode, { source: oldSelector, shape: { lP: "object" } });
    const generate = () => prepareTask(process.cwd(), entry, observed);
    const task = generate();
    assert(automatic(task));
    assert.deepEqual(reviewedFiles(task), [profilesFile]);
    assert.throws(() => prepare(entry));
    mode.source = oldSelector.replace("===p.b", "!==p.b");
    assert.throws(generate, /predicate/);
    mode.source = oldSelector;
    entry.candidate.rendererSha256 = "a".repeat(64);
    assert.throws(generate);
    entry.candidate.rendererSha256 = previous.rendererSha256;
    entry.rpc.candidate.kind = "scoped-client";
    assert.throws(generate);
});
