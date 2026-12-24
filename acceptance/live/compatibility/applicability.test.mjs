import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { applicability } from "../../../scripts/compatibility/audit.mjs";
import { begin, verifyEvidence } from "../../../scripts/compatibility/evidence.mjs";
import { selectedFiles } from "../../../scripts/compatibility/selection.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";
import {
    linuxDesktopEntry,
    previousLinuxDesktopEntry,
} from "../../../src/installer/official/linux-entry.ts";

test("neither changing the schema nor deleting it can detach a summary from a review", (t) => {
    const state = mkdtempSync(join(tmpdir(), "applicability-"));
    t.after(() => rmSync(state, { recursive: true, force: true }));
    const run = begin(state);
    run.step("test", () => {});
    run.finish("blocked", "fixture");
    const report = verifyEvidence(run.dir);
    writeFileSync(join(run.dir, "summary.md"), "approved");
    for (const schemaVersion of [2, 5, 999, null, undefined]) {
        writeFileSync(join(run.dir, "report.json"), JSON.stringify({ ...report, schemaVersion }));
        assert.throws(() => verifyEvidence(run.dir), /schema/);
    }
});

test("audit distinguishes recorded evidence, the actual current installation, and human review", () => {
    const match = { pinned: true, sourceMatches: true, installationMatches: true };
    const pending = {
        status: "pending",
        historical: false,
        controller: "a".repeat(40),
        mainAtStart: "a".repeat(40),
    };
    assert.equal(applicability(pending, match).engineeringReview, "current");
    for (const key of Object.keys(match)) {
        const stale = applicability(pending, { ...match, [key]: false });
        assert.equal(stale.engineeringReview, "unavailable");
        assert.equal(stale.appliesToCurrentProduct, false);
    }
    const history = applicability({ ...pending, historical: true }, match);
    assert.equal(history.appliesToCurrentProduct, false);
    assert.equal(history.engineeringReview, "historical-only");
    const compatible = applicability({ ...pending, status: "compatible" }, match);
    assert.equal(compatible.engineeringReview, "unavailable");
    assert.equal(compatible.appliesToCurrentProduct, false);
});

function deploy(store, version) {
    const files = ["bin/codex-enhancer.js", "installer/official/linux-command.js"].map((path) => ({
        path,
        sha256: sha256(version),
    }));
    const bytes = JSON.stringify({ version, files, platform: "linux-x86_64" });
    const id = sha256(bytes);
    const dir = join(store, id);
    mkdirSync(join(dir, "dist"), { recursive: true });
    writeFileSync(join(dir, "release.json"), bytes, { mode: 0o600 });
    const runtime = join(dir, "dist/bin/codex-enhancer.js");
    mkdirSync(join(dir, "dist/bin"));
    mkdirSync(join(dir, "dist/installer/official"), { recursive: true });
    for (const { path } of files) writeFileSync(join(dir, "dist", path), version, { mode: 0o600 });
    return { id, dir, runtime };
}

test("pin the launcher separately from the selected runtime, including after pointer rollback", (t) => {
    const data = mkdtempSync(join(tmpdir(), "launcher-%20 $-"));
    t.after(() => rmSync(data, { recursive: true, force: true }));
    const store = join(data, "codex-enhancer/official/state/releases");
    const active = deploy(store, "1.2.0"),
        bootstrap = deploy(store, "1.1.9");
    const installed = { status: "admitted", release: active.id, version: "1.2.0" };
    const pointer = join(store, "active.json");
    mkdirSync(join(data, "applications"));
    const entry = join(data, "applications/codex-enhancer.desktop");
    const desktop = linuxDesktopEntry(bootstrap.runtime);
    writeFileSync(entry, desktop, { mode: 0o600 });
    writeFileSync(pointer, JSON.stringify({ current: active.id }), { mode: 0o600 });
    const check = () => selectedFiles(installed, data);
    assert.equal(check().entry, bootstrap.id);
    writeFileSync(entry, previousLinuxDesktopEntry(bootstrap.runtime));
    assert.equal(check().entry, bootstrap.id);
    for (const altered of [
        previousLinuxDesktopEntry(bootstrap.runtime, "applications-development"),
        desktop.replace("Name[zh_CN]=Codex 增强版", "Name[zh_CN]=other"),
    ]) {
        writeFileSync(entry, altered);
        assert.throws(check, /desktop launcher changed/);
    }
    writeFileSync(entry, desktop);
    for (const { runtime } of [active, bootstrap]) {
        const version = runtime === active.runtime ? "1.2.0" : "1.1.9";
        writeFileSync(runtime, "replaced");
        assert.throws(check, /selected files/);
        writeFileSync(runtime, version);
    }
    writeFileSync(entry, `${desktop}Exec=other\n`);
    assert.throws(check);
    for (const extra of [
        "Hidden=true",
        "DBusActivatable=true",
        "TryExec=/tmp/other",
        "[Other]",
        " Type=Link",
    ]) {
        writeFileSync(entry, desktop + extra + "\n");
        assert.throws(check);
    }
    for (const change of ["Name=Other", "Terminal=true", "Terminal"]) {
        const key = change.split("=")[0];
        writeFileSync(entry, desktop.replace(new RegExp("^" + key + "=.*", "m"), change));
        assert.throws(check, /desktop launcher changed/);
    }
    writeFileSync(entry, desktop);
    writeFileSync(pointer, JSON.stringify({ current: bootstrap.id }));
    assert.throws(check, /selected release/);
    assert.throws(() => selectedFiles({ status: "not-installed" }, data));
});

test("broken desktop or pointer links are conflicts, not evidence of an absent installation", (t) => {
    const data = mkdtempSync(join(tmpdir(), "dangling-installation-"));
    t.after(() => rmSync(data, { recursive: true, force: true }));
    const absent = () => selectedFiles({ status: "not-installed" }, data);
    assert.deepEqual(absent(), { status: "not-installed" });
    for (const file of [
        "applications/codex-enhancer.desktop",
        "codex-enhancer/official/state/releases/active.json",
    ]) {
        const path = join(data, file);
        mkdirSync(dirname(path), { recursive: true });
        symlinkSync("gone", path);
        assert.throws(absent, /installation state changed/);
        rmSync(path);
    }
});
