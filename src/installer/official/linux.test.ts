import assert from "node:assert/strict";
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { assertLinuxSource } from "../detect.js";
import { isOfficialRpm, requireCompatibleBuild } from "../official-rpm.js";
import { versionManifest } from "../release/manifest.js";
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

function linuxRpmFixture(context: TestContext) {
    const home = mkdtempSync(join(tmpdir(), "enhancer-rpm-"));
    const env = process.env;
    context.after(() => {
        process.env = env;
        rmSync(home, { recursive: true, force: true });
    });
    process.env = {
        ...env,
        HOME: home,
        XDG_CONFIG_HOME: home,
        XDG_DATA_HOME: home,
        XDG_STATE_HOME: home,
        XDG_SESSION_TYPE: "wayland",
        WAYLAND_DISPLAY: "wayland-1",
        NIXOS_OZONE_WL: "1",
    };
    const root = join(home, "codex-enhancer", "official");
    const dist = join(root, "dist");
    cpSync(join(__dirname, "../.."), dist, { recursive: true });
    const manifest = versionManifest(dist, "1.0.0", "linux-x86_64");
    writeFileSync(join(root, "release.json"), JSON.stringify(manifest));
    const load = createRequire(join(dist, "installer", "official", "linux-install.js"));
    const installer = load("./linux-install.js") as typeof import("./linux-install.js");
    const target = load("../in-place/target.js") as typeof import("../in-place/target.js");
    const inPlace = load("../in-place/index.js") as typeof import("../in-place/index.js");
    const processes = load("./linux-process.js") as typeof import("./linux-process.js");
    context.mock.method(inPlace, "inPlaceStatus", () => ({ kind: "not-installed" }));
    context.mock.method(target, "requireCompatibleRpm", () => {});
    context.mock.method(
        load("./linux-host.js") as typeof import("./linux-host.js"),
        "linuxBuild",
        () => "fixture",
    );
    const running = context.mock.method(processes, "linuxDesktopProcesses", () => []);
    const files = load("node:fs") as typeof import("node:fs");
    const read = files.readFileSync;
    context.mock.method(files, "readFileSync", (...args: Parameters<typeof read>) =>
        args[0] === "/usr/share/applications/chatgpt.desktop"
            ? "[Desktop Entry]\nExec=chatgpt %U\n"
            : read(...args),
    );
    assert.equal(installer.linuxOfficialRoot, root);
    return {
        install: () => installer.installLinuxLauncher(root),
        uninstall: installer.uninstallLinuxLauncher,
        root,
        running,
        launcher: load("./launch.js") as typeof import("./launch.js"),
        commands: load("node:child_process") as typeof import("node:child_process"),
    };
}

test("the installed Linux Enhancer leaves display and input method selection to the RPM", {
    skip: process.platform !== "linux" || process.arch !== "x64",
}, async (context) => {
    const { install, launcher, commands } = linuxRpmFixture(context);
    const { path } = install();
    const entry = readFileSync(path, "utf8");
    assert.equal(existsSync(join(path, "..", "chatgpt.desktop")), false);
    assert.match(entry, /^Exec="[^"]+" "[^"]+\/codex-enhancer\.js" official desktop start$/m);
    assert.match(entry, /state\/releases\/[a-f0-9]{64}\/dist/);
    install();
    assert.equal(readFileSync(path, "utf8"), entry);

    const intercepted = new Error("captured RPM launch");
    const spawn = context.mock.method(commands, "spawn", () => {
        throw intercepted;
    });
    await assert.rejects(launcher.launchOfficial({}), intercepted);
    assert.deepEqual(spawn.mock.calls[0]?.arguments.slice(0, 2), [
        "/usr/lib/chatgpt/codex-launcher",
        [
            "--class=codex-enhancer",
            "--remote-debugging-port=0",
            "--remote-debugging-address=127.0.0.1",
        ],
    ]);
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
    assert.throws(() => migrateLinuxBoard(state, old), /目标非空/);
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

test("a running enhanced RPM window blocks launcher replacement before touching the installation", {
    skip: process.platform !== "linux",
}, (context) => {
    const { install, running } = linuxRpmFixture(context);
    running.mock.mockImplementation(() => [
        {
            args: ["--class=codex-enhancer"],
            pid: 22,
            created: "fixture",
            parent: 1,
            group: 22,
            binary: "ChatGPT",
        },
    ]);
    assert.throws(install, /完全退出/);
});

test("a modified shortcut, historical dist and release evidence survive official uninstallation", {
    skip: process.platform !== "linux" || process.arch !== "x64",
}, (context) => {
    const { install, uninstall, root } = linuxRpmFixture(context);
    const { path } = install();
    const original = readFileSync(path, "utf8");
    const custom = original.replace("desktop start", "desktop start --enable-wayland-ime");
    writeFileSync(path, custom);
    assert.throws(install, /已保留/);
    assert.throws(uninstall, /已保留/);
    assert.equal(readFileSync(path, "utf8"), custom);
    writeFileSync(path, original);
    const unknown = join(root, "dist", "unknown");
    writeFileSync(unknown, "keep");
    uninstall();
    assert.equal(existsSync(path), false);
    assert.equal(readFileSync(unknown, "utf8"), "keep");
    assert.ok(existsSync(join(root, "state/releases/active.json")));
});
