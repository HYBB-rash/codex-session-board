import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import {
    officialPort,
    ownsOfficialConnection,
    ownsOfficialLaunch,
    probeOfficial,
} from "./launch.js";

test("a stale PID never authorizes a page even if a port file remains", () => {
    const launch = {
        pid: Number.MAX_SAFE_INTEGER,
        created: "dead",
        build: "test",
        appDir: "/Applications/ChatGPT.app",
        binary: process.execPath,
        startedAt: new Date().toISOString(),
        dataDir: tmpdir(),
    };
    assert.ok(!ownsOfficialLaunch(launch));
    assert.equal(officialPort(launch), null);
    assert.ok(!ownsOfficialConnection(launch, 12345));
});

function linuxPortFixture(t: TestContext) {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), "enhancer-proof-")));
    const env = process.env;
    process.env = { ...env, XDG_CONFIG_HOME: root };
    t.after(() => {
        process.env = env;
        rmSync(root, { recursive: true, force: true });
    });
    const dataDir = join(root, "Codex");
    mkdirSync(dataDir);
    const launch = {
        pid: process.pid,
        created: "test",
        build: "test",
        appDir: root,
        binary: process.execPath,
        startedAt: new Date(Date.now() - 3000).toISOString(),
        dataDir,
    };
    writeFileSync(join(root, "launch.json"), JSON.stringify(launch), { mode: 0o600 });
    const file = join(dataDir, "DevToolsActivePort");
    writeFileSync(file, "32001\n/devtools/browser/abc", { mode: 0o600 });
    return { root, launch };
}

test("port or process replacement revokes discovery and the established connection", {
    skip: process.platform !== "linux",
}, async (t) => {
    const { root, launch } = linuxPortFixture(t);
    const processes = createRequire(__filename)(
        "./linux-process.js",
    ) as typeof import("./linux-process.js");
    const own = t.mock.method(processes, "ownsLinuxLaunch", () => true);
    const listen = t.mock.method(processes, "linuxOwnsPort", () => true);
    const socket = t.mock.method(processes, "linuxConnectionOwner", () => true);
    assert.ok(ownsOfficialConnection(launch, 32001, 32002));
    assert.deepEqual(socket.mock.calls[0]?.arguments, [process.pid, 32001, 32002]);
    assert.ok(!ownsOfficialConnection(launch, 32003));
    socket.mock.mockImplementation(() => false);
    assert.ok(!ownsOfficialConnection(launch, 32001));
    listen.mock.mockImplementation(() => false);
    assert.equal(officialPort(launch), null);
    listen.mock.mockImplementation(() => true);
    t.mock.method(globalThis, "fetch", async () => {
        own.mock.mockImplementation(() => false);
        return Response.json([
            {
                id: "abc",
                type: "page",
                url: "app://-/index.html",
                webSocketDebuggerUrl: "ws://127.0.0.1:32001/devtools/page/abc",
            },
        ]);
    });
    const result = await probeOfficial(process.pid, root);
    assert.equal(result.running, false);
    assert.deepEqual(result.pages, []);
    assert.equal(result.port, null);
});
