import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { assertLinuxSource } from "../detect.js";
import { isOfficialRpm, requireCompatibleBuild } from "../official-rpm.js";
import { isDesktopUrl } from "./linux-command.js";
import { canManageEntry, removeLegacyEntry, stockEntry } from "./linux-install.js";
import { linuxDataDir } from "./linux-launch.js";
import { migrateLinuxBoard } from "./linux-migration.js";
import { linuxLoopbackOwner } from "./linux-process.js";

const listener = 'LISTEN 0 10 127.0.0.1:42150 0.0.0.0:* users:(("ChatGPT",pid=20,fd=3))';

test("Linux devtools needs one IPv4 loopback listener owned by the registered process", () => {
    assert.equal(linuxLoopbackOwner(listener, 42150, 20), true);
    assert.equal(linuxLoopbackOwner(listener, 42150, 21), false);
    assert.equal(linuxLoopbackOwner(listener.replace("127.0.0.1", "0.0.0.0"), 42150, 20), false);
    assert.equal(
        linuxLoopbackOwner(
            listener.replace(
                '("ChatGPT",pid=20,fd=3)',
                '("ChatGPT",pid=20,fd=3),("other",pid=21,fd=3)',
            ),
            42150,
            20,
        ),
        false,
    );
    assert.equal(linuxLoopbackOwner(`${listener}\n${listener}`, 42150, 20), false);
});

test("the registered App can share its debug listener with direct children using the inherited descriptor", () => {
    const inherited =
        'LISTEN 0 10 127.0.0.1:42150 0.0.0.0:* users:(("codex",pid=21,fd=3),("MainThread",pid=22,fd=3),("ChatGPT",pid=20,fd=3))';
    const child = (owner: number) => [21, 22].includes(owner);
    assert.equal(linuxLoopbackOwner(inherited, 42150, 20, child), true);
    assert.equal(
        linuxLoopbackOwner(inherited.replace("pid=22,fd=3", "pid=22,fd=4"), 42150, 20, child),
        false,
    );
    assert.equal(linuxLoopbackOwner(inherited, 42150, 20), false);
    assert.equal(
        linuxLoopbackOwner(inherited.replace('("ChatGPT",pid=20,fd=3)', ""), 42150, 20, () => true),
        false,
    );
    assert.equal(
        linuxLoopbackOwner(inherited.replace("pid=21", "pid=23"), 42150, 20, child),
        false,
    );
});

test("the original launcher keeps protocol handlers and RPM desktop actions", () => {
    const source = `[Desktop Entry]\nName=Codex\nExec=chatgpt %U\nDBusActivatable=true\nMimeType=x-scheme-handler/codex;\n[Desktop Action Update]\nExec=updater\n`;
    const entry = stockEntry(source, '"/path with spaces/node" official desktop open-original');
    assert.match(entry, /^Exec="\/path with spaces\/node" official desktop open-original %U$/m);
    assert.match(entry, /^MimeType=x-scheme-handler\/codex;$/m);
    assert.match(entry, /\[Desktop Action Update\]\nExec=updater/);
    assert.doesNotMatch(entry, /^DBusActivatable=/m);
});

test("old board data publishes as a unit and retains destination edits on retry", (context) => {
    const fixture = mkdtempSync(join(tmpdir(), "enhancer-linux-migration-"));
    context.after(() => rmSync(fixture, { recursive: true, force: true }));
    const old = join(fixture, "old");
    const state = join(fixture, "new");
    const source = join(old, "session-board");
    const target = join(state, "session-board");
    mkdirSync(source, { recursive: true });
    mkdirSync(state);
    writeFileSync(join(source, "config.json"), "{broken");
    writeFileSync(join(source, "ledger.json"), '{"account":{}}');
    writeFileSync(join(source, "board-service.json"), "{}");
    assert.throws(() => migrateLinuxBoard(state, old), SyntaxError);
    assert.deepEqual(readdirSync(state), []);
    writeFileSync(join(source, "config.json"), "{}");
    migrateLinuxBoard(state, old);
    assert.deepEqual(readdirSync(target).sort(), ["config.json", "ledger.json"]);
    writeFileSync(join(target, "config.json"), '{"port":12345}');
    migrateLinuxBoard(state, old);
    assert.equal(readFileSync(join(target, "config.json"), "utf8"), '{"port":12345}');
    assert.equal(readFileSync(join(source, "config.json"), "utf8"), "{}");
});

test("official RPM identity and renderer hashes stay scoped to the exact build", () => {
    const key = "RSA/SHA512, Key ID 4a3b4a566c4660e4";
    const rpm = "chatgpt-26.1209.22210-1.x86_64";
    assert.ok(isOfficialRpm(rpm, key));
    assert.ok(!isOfficialRpm(rpm, "(none)"));
    assert.ok(!isOfficialRpm(rpm.replace("chatgpt", "codex-desktop"), key));
    assert.ok(!isOfficialRpm(rpm.replace("x86_64", "aarch64"), key));
    const installed = requireCompatibleBuild("26.1209.21633");
    const current = requireCompatibleBuild("26.1209.22210");
    assert.notEqual(current.rendererSha256, installed.rendererSha256);
    assert.notEqual(current.backendSha256, installed.backendSha256);
    const next = requireCompatibleBuild("26.1209.32027");
    for (const key of ["archiveSha256", "rendererSha256", "backendSha256"] as const)
        assert.equal(new Set([installed[key], current[key], next[key]]).size, 3);
    assert.throws(() => requireCompatibleBuild("26.1209.32028"), /兼容性/);
    assert.throws(() => requireCompatibleBuild("26.1201.41126"), /兼容性/);
});

test("the original desktop entry accepts ChatGPT URL and file arguments without flags", () => {
    assert.ok(
        ["https://example.org", "codex://chat", "file:///tmp/a", "/tmp/a b"].every(isDesktopUrl),
    );
    assert.ok(!isDesktopUrl("--remote-debugging-port=0"));
    assert.ok(!isDesktopUrl("unknown:scheme"));
});

test("migration only retires the Enhancer-managed community desktop entry", (context) => {
    const dir = mkdtempSync(join(tmpdir(), "enhancer-desktop-"));
    context.after(() => rmSync(dir, { recursive: true, force: true }));
    const official = join(dir, "chatgpt.desktop");
    const legacy = join(dir, "codex-desktop.desktop");
    const custom = "[Desktop Entry]\nExec=chatgpt --enable-wayland-ime %U\n";
    writeFileSync(official, custom);
    writeFileSync(legacy, custom);
    removeLegacyEntry(dir);
    assert.equal(readFileSync(legacy, "utf8"), custom);
    assert.equal(canManageEntry(official), false);
    writeFileSync(legacy, stockEntry(custom, "old"));
    removeLegacyEntry(dir);
    assert.deepEqual(readdirSync(dir), ["chatgpt.desktop"]);
});

test("a previous community copy cannot be launched with the new RPM adapter", {
    skip: process.platform !== "linux",
}, (context) => {
    const dir = mkdtempSync(join(tmpdir(), "enhancer-source-"));
    context.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, "codex-launcher"), "");
    assertLinuxSource(dir);
    mkdirSync(join(dir, ".codex-linux"));
    assert.throws(() => assertLinuxSource(dir), /社区版/);
});

test("the stock RPM uses the XDG profile even when the old launcher override is set", {
    skip: process.platform !== "linux",
}, (context) => {
    const env = process.env;
    context.after(() => {
        process.env = env;
    });
    process.env = {
        ...env,
        XDG_CONFIG_HOME: "/tmp/example",
        CODEX_ELECTRON_USER_DATA_PATH: "/tmp/old",
    };
    assert.equal(linuxDataDir(), "/tmp/example/Codex");
});
