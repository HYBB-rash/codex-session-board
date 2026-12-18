import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { materialize, prepareTask } from "../../../scripts/compatibility/adapter.mjs";
import { sidebarMode } from "../../../src/extensions/desktop/native-modules.ts";

const adapter = "src/extensions/desktop/native-modules.ts";
const atom = { value: "work" };
const preference = { id: "qixt", shape: { on: "getter", selected: "getter" } };
const inputs = { rpc: { candidate: { kind: "scoped-client" } }, candidate: { version: "26.1.2" } };
function sample(id, key, test = "get(p.selected)===p.on") {
    const source = `function(e,t,n){var p=n("qixt");let mode=atoms.register(root,(s,{get:get})=>s.derived$(null,()=>${test}?"work":"codex"));n.d(t,{},{${key}:mode})}`;
    return { id, key, shape: { [key]: "object" }, source };
}
function loader({ id, key, source }, loaded = true) {
    return Object.assign(() => assert.fail("factory execution"), {
        m: { [id]: { toString: () => source } },
        c: loaded ? { [id]: { id, exports: { [key]: atom } } } : {},
    });
}
const base = sample("pasN", "l");
const windowPair = (update) => ({
    reference: { status: "pass", factories: [base, {}, preference] },
    candidate: {
        status: "mode-regression",
        state: { mode: null, commands: true },
        factories: [update, {}, preference],
    },
});

for (const [kind, update] of [
    ["module id", sample("other", "l")],
    ["compressed export", sample("pasN", "renamed")],
]) {
    test(`controlled ${kind} drift: only the reviewed mode projection may restore a loaded atom`, async (t) => {
        assert.equal(sidebarMode(loader(base)).lP, atom);
        assert.equal(sidebarMode(loader(update)).lP, undefined);
        const task = prepareTask(process.cwd(), inputs, windowPair(update));
        assert.deepEqual(Object.keys(task.sites), ["mode"]);
        const edits = [
            {
                path: adapter,
                site: "mode",
                code: `modeExports(modules,"${update.id}",["derived$(",'?"work":"codex"',"{${update.key}:"],{lP:"${update.key}"},true)`,
            },
        ];
        const changed = materialize(process.cwd(), task, edits);
        assert.deepEqual(Object.keys(changed), [adapter]);
        const dir = mkdtempSync(join(tmpdir(), "mode-adapter-"));
        t.after(() => rmSync(dir, { recursive: true, force: true }));
        const file = join(dir, "native-modules.ts");
        writeFileSync(file, changed[adapter]);
        const next = await import(pathToFileURL(file));
        assert.equal(next.sidebarMode(loader(update)).lP, atom);
        assert.equal(next.sidebarMode(loader(base)).lP, atom);
        assert.equal(next.sidebarMode(loader(update, false)).lP, undefined);
    });
}

test("an unrelated object or changed mode predicate cannot be explained by an alias", () => {
    for (const test of [
        "get(p.selected)!==p.on",
        "other===p.on",
        "get(other.selected)===p.on",
        "get(p.absent)===p.on",
    ]) {
        assert.throws(() =>
            prepareTask(process.cwd(), inputs, windowPair(sample("new", "renamed", test))),
        );
    }
    const other = sample("new", "renamed");
    other.source = other.source.replace("renamed:mode", "renamed:unrelated");
    assert.throws(() => prepareTask(process.cwd(), inputs, windowPair(other)));
});
