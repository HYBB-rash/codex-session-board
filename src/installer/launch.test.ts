import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test, { type TestContext } from "node:test";
import { sha256File } from "./asar.js";
import { loaderStub, PATCH_VERSION } from "./constants.js";
import type { InstallState } from "./install.js";
import { outputDir } from "./paths.js";
import { createArchive } from "./test-support/archive.js";

const mac = process.platform === "darwin";

function scratch(context: TestContext): string {
    const root = mkdtempSync(path.join(realpathSync(tmpdir()), "enhancer-launch-"));
    context.after(() => rmSync(root, { recursive: true, force: true }));
    return root;
}

function fixtureApp(app: string) {
    const resources = path.join(app, mac ? "Contents/Resources" : "resources");
    mkdirSync(resources, { recursive: true });
    const launcher = path.join(app, mac ? "Contents/MacOS/FakeCodex" : "codex-launcher");
    mkdirSync(path.dirname(launcher), { recursive: true });
    if (mac) {
        writeFileSync(
            path.join(app, "Contents", "Info.plist"),
            '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>' +
                "<key>CFBundleExecutable</key><string>FakeCodex</string></dict></plist>",
        );
    }
    const script = [
        "#!/usr/bin/env node",
        "const env = process.env;",
        "console.log(JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2),",
        "cli: env.CODEX_CLI_PATH, socket: env.CODEX_LINUX_APP_SERVER_BRIDGE_SOCKET,",
        "appId: env.CODEX_LINUX_APP_ID, state: env.CODEX_ENHANCER_STATE_DIR,",
        "profile: env.CODEX_ELECTRON_USER_DATA_PATH, home: env.CODEX_HOME,",
        "config: env.XDG_CONFIG_HOME }));",
    ].join("\n");
    writeFileSync(launcher, `${script}\n`, { mode: 0o700 });
    return resources;
}

function fixtureInstallation(root: string, source: string) {
    const stateDir = path.join(root, "state");
    const app = path.join(stateDir, mac ? "Codex Enhancer.app" : "test-app");
    const resources = fixtureApp(app);
    const dist = path.join(root, "dist");
    cpSync(outputDir, dist, { recursive: true });
    const binary = path.join(dist, "bin", "codex-enhancer.js");
    const entry = { codexVersion: "fixture", runtimeType: null, chromiumVersion: "fixture" };
    const archive = path.relative(app, path.join(resources, "app.asar"));
    createArchive(path.join(app, archive), [{ path: "main.js", data: loaderStub() }]);
    const patchedSha256 = sha256File(path.join(app, archive));
    const receipt: InstallState = {
        schema: 1,
        status: "installed",
        patchVersion: PATCH_VERSION,
        installedAt: "fixture",
        source: { path: source, ...entry, rpm: null },
        target: { kind: "test-copy", path: app },
        app: { ...entry, archive, entry: "main.js" },
        files: { archive: { path: archive, originalSha256: "fixture", patchedSha256 } },
        backup: { archive: "fixture" },
        loader: { sentinel: "fixture", link: "fixture", runtime: "fixture" },
    };
    writeFileSync(path.join(stateDir, "install.json"), JSON.stringify(receipt));
    return { app, binary, dist, resources, stateDir };
}

function fixtureEnvironment(cwd: string): NodeJS.ProcessEnv {
    const { PATH } = process.env;
    const env = {
        ...process.env,
        PATH: [path.dirname(process.execPath), PATH].filter(Boolean).join(path.delimiter),
        CODEX_ENHANCER_LOG_STDOUT: "0",
        XDG_RUNTIME_DIR: path.join(cwd, "runtime"),
    };
    delete env.CODEX_CLI_PATH;
    delete env.CODEX_ENHANCER_BRIDGE_SOCKET;
    delete env.CODEX_LINUX_APP_SERVER_BRIDGE_SOCKET;
    delete env.CODEX_LINUX_APP_ID;
    return env;
}

test("legacy deployments cannot use relocated copies, standalone profiles or a custom desktop socket", (context) => {
    const cwd = scratch(context);
    const source = path.join(cwd, mac ? "Stock Codex.app" : "stock");
    fixtureApp(source);
    for (const name of ["first deployment", "second deployment"]) {
        const installed = fixtureInstallation(path.join(cwd, name), source);
        const receipt = path.join(installed.stateDir, "install.json");
        const prior = readFileSync(receipt);
        const result = spawnSync(process.execPath, [installed.binary, "launch", "--fixture"], {
            cwd,
            env: {
                ...fixtureEnvironment(cwd),
                CODEX_ENHANCER_SOURCE: source,
                CODEX_CLI_PATH: "commands/custom codex",
                CODEX_ENHANCER_BRIDGE_SOCKET: "custom/desktop.sock",
            },
            encoding: "utf8",
        });
        assert.equal(result.status, 1);
        assert.match(result.stderr, /参数无效|用法/);
        assert.equal(result.stdout, "");
        assert.deepEqual(readFileSync(receipt), prior);
        for (const pathName of ["codex-home", "user-data", "xdg-config", "official"])
            assert.equal(existsSync(path.join(installed.stateDir, pathName)), false);
    }
});
