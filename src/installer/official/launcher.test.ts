import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test from "node:test";
import { installLauncher } from "./launcher.js";
import { manageShortcut, windowsShortcut } from "./windows-shortcut.js";

test("the launcher is a signed app bundle that runs the official start command", {
    skip: process.platform !== "darwin",
}, (context) => {
    const root = mkdtempSync(path.join(realpathSync.native(tmpdir()), "codex-board-launcher-"));
    context.after(() => rmSync(root, { recursive: true, force: true }));
    const destination = path.join(root, "Codex 看板.app");
    const result = installLauncher({ destination });
    assert.deepEqual(installLauncher({ destination }), result);
    assert.equal(result.path, destination);
    const script = readFileSync(path.join(destination, "Contents", "MacOS", "launcher"), "utf8");
    assert.match(script, /'official' 'start'/);
    assert.doesNotMatch(script, /--app|--no-sandbox|--user-data-dir/);
    assert.match(
        readFileSync(path.join(destination, "Contents", "Info.plist"), "utf8"),
        /<key>LSUIElement<\/key><true\/>/,
    );
    assert.equal(existsSync(path.join(destination, "Contents", "PkgInfo")), true);
    execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", destination], {
        stdio: "pipe",
    });
});

test("a launcher never signs or edits a pre-existing app through a link", {
    skip: process.platform !== "darwin",
}, (t) => {
    const root = mkdtempSync(path.join(realpathSync.native(tmpdir()), "enhancer-mac-alias-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const destination = path.join(root, "Codex 看板.app");
    symlinkSync(root, destination);
    assert.throws(() => installLauncher({ destination }), /已保留/);
    assert.equal(existsSync(path.join(root, "Contents")), false);
});

test("Windows creates its own shortcut, reuses it and never overwrites an existing user file", {
    skip: process.platform !== "win32",
}, (t) => {
    const destination = mkdtempSync(path.join(realpathSync.native(tmpdir()), "enhancer-shortcut-"));
    t.after(() => rmSync(destination, { recursive: true, force: true }));
    const result = installLauncher({ destination });
    assert.equal(result.path, path.join(destination, "Codex 看板.lnk"));
    const link = readFileSync(result.path);
    assert.ok(link.length);
    assert.deepEqual(installLauncher({ destination }), result);
    assert.deepEqual(readFileSync(result.path), link);
    assert.deepEqual(windowsShortcut("update", destination), result);
    assert.deepEqual(windowsShortcut("uninstall", destination), result);
    assert.equal(existsSync(result.path), false);
    assert.deepEqual(installLauncher({ destination }), result);
    writeFileSync(result.path, "custom user file");
    assert.throws(() => installLauncher({ destination }));
    assert.throws(() => windowsShortcut("update", destination));
    assert.throws(() => windowsShortcut("uninstall", destination));
    assert.equal(readFileSync(result.path, "utf8"), "custom user file");
});

test("shortcut publication binds the specific file, account store and installation before retiring it", (t) => {
    const root = mkdtempSync(path.join(realpathSync.native(tmpdir()), "shortcut-case-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const store = path.join(root, "records");
    const create = (staged: string) => writeFileSync(staged, "fresh", { flag: "wx" });
    const { path: link } = manageShortcut("install", root, store, "first", create);
    assert.throws(() => manageShortcut("update", root, store, "second", create));
    assert.throws(() =>
        manageShortcut("uninstall", root, path.join(root, "other"), "first", create),
    );
    manageShortcut("update", root, store, "first", (file) =>
        writeFileSync(file, "updated", { flag: "wx" }),
    );
    assert.equal(readFileSync(link, "utf8"), "updated");
    assert.throws(() =>
        manageShortcut("update", root, store, "first", (file) => {
            create(file);
            writeFileSync(link, "edited during staging");
        }),
    );
    assert.equal(readFileSync(link, "utf8"), "edited during staging");
    assert.throws(() => manageShortcut("uninstall", root, store, "first", create));
    assert.equal(readFileSync(link, "utf8"), "edited during staging");
});
