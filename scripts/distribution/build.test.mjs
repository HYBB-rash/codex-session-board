import assert from "node:assert/strict";
import { test } from "node:test";
import { targetPlan } from "./build.mjs";
import { requireBuilder } from "./macos/package.mjs";

test("local compilation and deferred Mac builds never contact an implicit SSH host", () => {
    assert.deepEqual(targetPlan("core", "linux-x86_64"), []);
    assert.deepEqual(targetPlan("local", "macos-arm64"), ["macos-arm64"]);
    assert.deepEqual(targetPlan("local", "windows-x64"), ["windows-x64"]);
    assert.deepEqual(targetPlan("stage", "linux-x86_64"), ["linux-x86_64", "windows-x64"]);
    assert.throws(() => targetPlan("stage", "windows-x64"), /Fedora/);
    assert.throws(() => targetPlan("all", "linux-x86_64", ""), /SSH alias/);
    assert.deepEqual(targetPlan("all", "linux-x86_64", "verified-mac"), [
        "linux-x86_64",
        "macos-arm64",
        "windows-x64",
    ]);
});

test("Mac builds accept an explicit host alias without accepting shell or SSH arguments", () => {
    assert.equal(requireBuilder("ci.mac-01"), "ci.mac-01");
    for (const value of [
        undefined,
        "",
        "-F",
        "a b",
        "a;true",
        "host\nnext",
        "demo@host",
        "foo/bar",
    ])
        assert.throws(() => requireBuilder(value), /SSH alias/);
});
