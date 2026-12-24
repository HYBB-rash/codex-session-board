import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    symlinkSync,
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
import { linuxDesktopEntry } from "./linux-entry.js";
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
    assert.equal(installer.linuxOfficialRoot, root);
    return {
        install: () => installer.installLinuxLauncher(root),
        uninstall: installer.uninstallLinuxLauncher,
        root,
        running,
        load,
        launcher: load("./launch.js") as typeof import("./launch.js"),
        commands: load("node:child_process") as typeof import("node:child_process"),
    };
}

function startingDesktop(t: TestContext) {
    const { load, running, commands } = linuxRpmFixture(t);
    const { launchLinux } = load("./linux-launch.js") as typeof import("./linux-launch.js");
    const host = load("./linux-host.js") as typeof import("./linux-host.js");
    const lock = t.mock.method(host, "instanceLock", () => true);
    const main = {
        pid: 22,
        parent: 1,
        group: 22,
        created: "100",
        args: ["--class=codex-enhancer"],
        binary: "/usr/lib/chatgpt/ChatGPT",
    };
    const fork = { ...main, pid: 23, parent: 22, group: 23 };
    const child = Object.assign(new ChildProcess(), { pid: main.pid });
    t.mock.method(commands, "spawn", () => child);
    const samples: (typeof main)[][] = [[]];
    running.mock.mockImplementation(
        () => samples.shift() ?? assert.fail("unexpected additional scan"),
    );
    return { launch: () => launchLinux(false, null), samples, main, fork, lock };
}

test("a fresh Fedora launch waits for a fork to exec and checks the profile only for a unique main process", {
    skip: process.platform !== "linux",
}, async (t) => {
    const { launch, samples, main, fork, lock } = startingDesktop(t);
    samples.push([fork, main], [main, { ...fork, group: 22, args: [] }], [main]);
    const result = await launch();
    assert.equal(result?.pid, main.pid);
    assert.equal(samples.length, 0);
    assert.equal(lock.mock.callCount(), 1);
    assert.equal(lock.mock.calls[0]?.arguments[1], main.pid);
});

test("a second desktop, changed process group or missing original process cannot become the launch", {
    skip: process.platform !== "linux",
}, async (t) => {
    const { launch, samples, main, fork, lock } = startingDesktop(t);
    for (const conflict of [[main, { ...fork, parent: 1 }], [{ ...main, group: 19 }], [fork]]) {
        samples.push(conflict);
        await assert.rejects(launch(), { issue: "quit" });
        samples.push([]);
    }
    assert.equal(lock.mock.callCount(), 0);
});

test("the installed Linux Enhancer enables Wayland input for its window in a Wayland session", {
    skip: process.platform !== "linux" || process.arch !== "x64",
}, async (context) => {
    const { install, launcher, commands } = linuxRpmFixture(context);
    const { path } = install();
    const entry = readFileSync(path, "utf8");
    assert.equal(existsSync(join(path, "..", "chatgpt.desktop")), false);
    assert.match(entry, /^Exec="[^"]+" "[^"]+\/codex-enhancer\.js" official desktop start$/m);
    assert.match(entry, /^Icon=chatgpt$/m);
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
            "--ozone-platform=wayland",
            "--enable-wayland-ime",
            "--wayland-text-input-version=3",
            "--remote-debugging-port=0",
            "--remote-debugging-address=127.0.0.1",
        ],
    ]);
});

test("both exact historical Fedora entries can be upgraded to multilingual names", {
    skip: process.platform !== "linux" || process.arch !== "x64",
}, (context) => {
    const { install } = linuxRpmFixture(context);
    const { path } = install();
    const current = readFileSync(path, "utf8");
    const old = current.replace(
        /^Name=Codex Enhancer\nName\[zh_CN\]=.+\nName\[zh_SG\]=.+$/m,
        "Name=Codex 增强版",
    );
    assert.notEqual(old, current);
    for (const icon of ["chatgpt", "applications-development"]) {
        writeFileSync(path, old.replace("Icon=chatgpt", "Icon=" + icon));
        install();
        assert.equal(readFileSync(path, "utf8"), current);
    }
    for (const custom of [
        current.replace("Icon=chatgpt", "Icon=applications-development"),
        current.replace("Name[zh_CN]=Codex 增强版", "Name[zh_CN]=custom"),
    ]) {
        writeFileSync(path, custom);
        assert.throws(install, { issue: "custom" });
        assert.equal(readFileSync(path, "utf8"), custom);
    }
});

test("the Fedora enhanced entry reuses the stock ChatGPT icon name", () => {
    const entry = linuxDesktopEntry(
        "/home/user/.local/share/codex-enhancer/official/state/releases/id/dist/bin/codex-enhancer.js",
    );
    assert.match(entry, /^Icon=chatgpt$/m);
});

test("the Linux Enhancer does not force the Wayland backend outside a Wayland session", {
    skip: process.platform !== "linux" || process.arch !== "x64",
}, async (context) => {
    const { launcher, commands } = linuxRpmFixture(context);
    Object.assign(process.env, { XDG_SESSION_TYPE: "x11", WAYLAND_DISPLAY: "" });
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
    assert.throws(() => migrateLinuxBoard(state, old), { issue: "migrationOccupied" });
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
    const latest = requireCompatibleBuild("26.1212.21740");
    assert.equal(next.binarySha256, installed.binarySha256);
    assert.notEqual(latest.binarySha256, next.binarySha256);
    assert.equal(latest.launcherSha256, next.launcherSha256);
    assert.throws(() => requireCompatibleBuild("26.1212.21741"), {
        reason: "package",
        version: "26.1212.21741",
    });
    for (const key of ["archiveSha256", "rendererSha256", "backendSha256"] as const)
        assert.equal(new Set([installed[key], current[key], next[key], latest[key]]).size, 4);
    assert.throws(() => requireCompatibleBuild("26.1209.32028"), {
        reason: "package",
        version: "26.1209.32028",
    });
    assert.throws(() => requireCompatibleBuild("26.1201.41126"), {
        reason: "package",
        version: "26.1201.41126",
    });
});

test("the original desktop entry accepts ChatGPT URL and file arguments without flags", () => {
    assert.ok(
        ["https://example.org", "codex://work", "file:///tmp/a", "/tmp/a b"].every(isDesktopUrl),
    );
    assert.ok(!isDesktopUrl("--remote-debugging-port=0"));
    assert.ok(!isDesktopUrl("unknown:scheme"));
});

test("installation and removal leave stock, community and custom entries byte-for-byte intact", {
    skip: process.platform !== "linux" || process.arch !== "x64",
}, (context) => {
    const { install, uninstall, root } = linuxRpmFixture(context);
    const directory = join(root, "../../applications");
    mkdirSync(directory);
    const originals = ["chatgpt", "codex-desktop", "custom"].map((name) => {
        const path = join(directory, `${name}.desktop`);
        const text = `[Desktop Entry]\nX-CodexEnhancer-Managed=true\nExec=${name} --enable-wayland-ime %U\n[Desktop Action Update]\nExec=updater\n`;
        writeFileSync(path, text);
        return { path, text };
    });
    install();
    for (const { path, text } of originals) assert.equal(readFileSync(path, "utf8"), text);
    uninstall();
    for (const { path, text } of originals) assert.equal(readFileSync(path, "utf8"), text);
    assert.equal(readdirSync(directory).length, originals.length);
});

test("a previous community copy cannot be launched with the new RPM adapter", {
    skip: process.platform !== "linux",
}, (context) => {
    const dir = mkdtempSync(join(tmpdir(), "enhancer-source-"));
    context.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, "codex-launcher"), "");
    assertLinuxSource(dir);
    mkdirSync(join(dir, ".codex-linux"));
    assert.throws(() => assertLinuxSource(dir), { issue: "community" });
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
    assert.throws(install, { issue: "quitEnhanced" });
});

test("a modified shortcut, historical dist and release evidence survive official uninstallation", {
    skip: process.platform !== "linux" || process.arch !== "x64",
}, (context) => {
    const { install, uninstall, root } = linuxRpmFixture(context);
    const { path } = install();
    const original = readFileSync(path, "utf8");
    const custom = original.replace("desktop start", "desktop start --enable-wayland-ime");
    writeFileSync(path, custom);
    assert.throws(install, { issue: "custom" });
    assert.throws(uninstall, { issue: "custom" });
    assert.equal(readFileSync(path, "utf8"), custom);
    writeFileSync(path, original);
    const unknown = join(root, "dist", "unknown");
    writeFileSync(unknown, "keep");
    uninstall();
    assert.equal(existsSync(path), false);
    assert.equal(readFileSync(unknown, "utf8"), "keep");
    assert.ok(existsSync(join(root, "state/releases/active.json")));
});

test("a custom entry created during Fedora launcher publication is never replaced", {
    skip: process.platform !== "linux" || process.arch !== "x64",
}, (context) => {
    const { install, root } = linuxRpmFixture(context);
    const applications = join(root, "../../applications");
    const target = join(applications, "codex-enhancer.desktop");
    const custom = "[Desktop Entry]\nExec=another-app\n";
    const files = createRequire(__filename)("node:fs") as typeof import("node:fs");
    const write = files.writeFileSync;
    context.mock.method(files, "writeFileSync", (...args: Parameters<typeof write>) => {
        write(...args);
        if (String(args[0]).startsWith(join(applications, ".codex-enhancer-")))
            write(target, custom, { flag: "wx" });
    });
    assert.throws(install);
    assert.equal(readFileSync(target, "utf8"), custom);
});

test("a concurrent edit after desktop inspection survives Fedora uninstall", {
    skip: process.platform !== "linux" || process.arch !== "x64",
}, (context) => {
    const { install, uninstall } = linuxRpmFixture(context);
    const { path } = install();
    const custom = "[Desktop Entry]\nExec=user-configured\n";
    const files = createRequire(__filename)("node:fs") as typeof import("node:fs");
    const read = files.readFileSync;
    context.mock.method(files, "readFileSync", (...args: Parameters<typeof read>) => {
        const original = read(...args);
        if (args[0] === path) writeFileSync(path, custom);
        return original;
    });
    assert.throws(uninstall);
    assert.equal(read(path, "utf8"), custom);
});

test("a Fedora launcher update preserves both entries if the destination changes twice", {
    skip: process.platform !== "linux" || process.arch !== "x64",
}, (context) => {
    const { install, root } = linuxRpmFixture(context);
    const { path } = install();
    const manifest = versionManifest(join(root, "dist"), "1.0.1", "linux-x86_64");
    writeFileSync(join(root, "release.json"), JSON.stringify(manifest));
    const files = createRequire(__filename)("node:fs") as typeof import("node:fs");
    const rename = files.renameSync;
    let saved = "";
    context.mock.method(files, "renameSync", (...args: Parameters<typeof rename>) => {
        if (args[0] !== path) return rename(...args);
        writeFileSync(path, "first edit");
        rename(...args);
        saved = String(args[1]);
        writeFileSync(path, "second edit", { flag: "wx" });
    });
    assert.throws(install, { issue: "conflict" });
    assert.equal(readFileSync(path, "utf8"), "second edit");
    assert.equal(readFileSync(saved, "utf8"), "first edit");
});

test("an enhanced launcher symlink cannot touch a user stock entry", {
    skip: process.platform !== "linux" || process.arch !== "x64",
}, (context) => {
    const { install, uninstall, root } = linuxRpmFixture(context);
    const applications = join(root, "../../applications");
    mkdirSync(applications);
    const stock = join(applications, "chatgpt.desktop");
    const enhanced = join(applications, "codex-enhancer.desktop");
    writeFileSync(stock, "custom user entry");
    symlinkSync(stock, enhanced);
    assert.throws(install, { issue: "custom" });
    assert.throws(uninstall, { issue: "custom" });
    assert.equal(readFileSync(enhanced, "utf8"), "custom user entry");
    assert.equal(readFileSync(stock, "utf8"), "custom user entry");
});

test("a stopped controller can change only the runtime of its single verified Fedora window", {
    skip: process.platform !== "linux" || process.arch !== "x64",
}, async (t) => {
    const { root, install, running, uninstall } = linuxRpmFixture(t);
    const { path } = install();
    const shortcut = readFileSync(path);
    const dist = join(root, "dist");
    const load = createRequire(join(dist, "installer", "official", "linux-install.js"));
    const control = load("./control.js") as typeof import("./control.js");
    const attach = load("./attach.js") as typeof import("./attach.js");
    const cli = load("./linux-command.js") as typeof import("./linux-command.js");
    const locks = join(root, "locks");
    const receipt = join(root, "state", "window-v2", "official");
    const board = join(receipt, "board.json");
    const active = join(root, "state", "releases", "active.json");
    const pointer = () => JSON.parse(readFileSync(active, "utf8"));
    const previous = pointer();
    mkdirSync(receipt, { recursive: true });
    const host = {
        pid: 22,
        parent: 1,
        group: 22,
        created: "fixture",
        binary: "ChatGPT",
        args: ["--class=codex-enhancer"],
    };
    running.mock.mockImplementation(() => [host]);
    writeFileSync(
        join(root, "release.json"),
        JSON.stringify(versionManifest(dist, "1.0.1", "linux-x86_64")),
    );
    const acquire = control.exclusiveControl;
    t.mock.method(control, "exclusiveControl", (...[name, run]: Parameters<typeof acquire>) =>
        acquire(name, run, locks),
    );
    t.mock.method(control, "requireTrustedDevice", () => {});
    let retired = false;
    let current = false;
    t.mock.method(
        attach,
        "withOfficialAttachment",
        async (
            pid: number,
            run: (page: { connection: object; current(): boolean }) => unknown,
            id?: string,
            directory?: string,
        ) => {
            assert.equal(pid, host.pid);
            assert.equal(id, undefined);
            assert.equal(directory, receipt);
            return run({ connection: {}, current: () => current });
        },
    );
    const probe = t.mock.method(attach, "evaluate", async () => retired);
    const command = (...args: string[]) => cli.linuxOfficialCommand(args, () => assert.fail());
    const update = () => command("update", root, "--keep-window");
    assert.throws(install, { issue: "quitEnhanced" });
    assert.throws(uninstall, { issue: "quitEnhanced" });
    await assert.rejects(command("update", root), { issue: "quitEnhanced" });
    await assert.rejects(command("install-launcher", "--keep-window"), {
        issue: "invalidArguments",
    });
    for (const lock of ["start", "controller", "installation"] as const)
        await acquire(lock, () => assert.rejects(update(), { issue: "busy" }), locks);
    writeFileSync(board, "{}");
    await assert.rejects(update(), { issue: "stop" });
    rmSync(board);
    running.mock.mockImplementation(() => [host, { ...host, pid: 23 }]);
    await assert.rejects(update(), { issue: "stop" });
    running.mock.mockImplementation(() => [host]);
    await assert.rejects(update(), { issue: "editor" });
    probe.mock.mockImplementationOnce(async () => true);
    await assert.rejects(update(), { issue: "notVacant" });
    probe.mock.mockImplementationOnce(async () => true);
    probe.mock.mockImplementationOnce(async () => true, probe.mock.callCount() + 1);
    await assert.rejects(update(), { issue: "active" });
    retired = true;
    await assert.rejects(update(), { issue: "active" });
    assert.deepEqual(pointer(), previous);
    current = true;
    probe.mock.mockImplementationOnce(async () => {
        writeFileSync(board, "{}");
        return true;
    });
    await assert.rejects(update(), { issue: "stop" });
    rmSync(board);
    probe.mock.mockImplementationOnce(async () => {
        writeFileSync(path, "custom");
        return true;
    });
    await assert.rejects(update(), { issue: "custom" });
    assert.equal(readFileSync(path, "utf8"), "custom");
    writeFileSync(path, shortcut);
    assert.deepEqual(pointer(), previous);
    assert.equal(await update(), "1.0.1");
    assert.deepEqual(readFileSync(path), shortcut);
    assert.equal(pointer().previous, previous.current);
    assert.notEqual(pointer().current, previous.current);
    assert.equal(await command("rollback"), "1.0.0");
    assert.equal(pointer().current, previous.current);
});
