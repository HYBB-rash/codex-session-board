import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import { launchOfficial } from "./launch.js";

function mockDarwin(t: TestContext) {
    const platform = Object.getOwnPropertyDescriptor(process, "platform");
    assert.ok(platform);
    Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
    t.after(() => {
        Object.defineProperty(process, "platform", platform);
    });
    const load = createRequire(__filename);
    const hosts = load("./mac-host.js") as typeof import("./mac-host.js");
    const processes = load("./mac-process.js") as typeof import("./mac-process.js");
    const commands = load("node:child_process") as typeof import("node:child_process");
    const child = Object.assign(new EventEmitter(), {
        pid: Number.MAX_SAFE_INTEGER,
        signalCode: null,
        exitCode: null,
        unref() {},
    });
    const spawn = t.mock.method(commands, "spawn", () => child);
    const locate = t.mock.method(hosts, "locateMac", () => ({
        appDir: "/Applications/ChatGPT.app",
        binary: "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT",
        build: "signed",
        dataDir: hosts.macDataDir(),
    }));
    t.mock.method(processes, "requireMacNetworkEvidence", async () => {});
    const running = t.mock.method(processes, "macHasDesktop", () => false);
    return { spawn, locate, running };
}

test("macOS never probes a stale page after the newly launched PID has exited", async (t) => {
    const { spawn } = mockDarwin(t);
    const fetch = t.mock.method(globalThis, "fetch", async () =>
        Response.json([{ type: "page", id: "stale", url: "app://-/index.html" }]),
    );
    const signals = t.mock.method(process, "kill", () => {
        throw new Error("ESRCH");
    });
    await assert.rejects(launchOfficial({}), /无法核实/);
    assert.equal(spawn.mock.callCount(), 1);
    assert.equal(fetch.mock.callCount(), 0);
    assert.ok(signals.mock.calls.every(({ arguments: args }) => args[1] === 0));
});

test("an unknown Mac build, preexisting process, alternate profile or extra switch prevents launch", async (t) => {
    const { spawn, locate, running } = mockDarwin(t);
    for (const options of [
        { appDir: "/tmp/other" },
        { dataDir: "/tmp/other" },
        { extraArgs: ["--no-sandbox"] },
    ])
        await assert.rejects(launchOfficial(options), /默认配置/);
    running.mock.mockImplementation(() => true);
    await assert.rejects(launchOfficial({}), /已在运行/);
    locate.mock.mockImplementation(() => {
        throw new Error("unknown build");
    });
    await assert.rejects(launchOfficial({}), /unknown build/);
    assert.equal(spawn.mock.callCount(), 0);
});
