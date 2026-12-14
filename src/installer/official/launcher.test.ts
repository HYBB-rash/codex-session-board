import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test from "node:test";
import { installLauncher } from "./launcher.js";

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
