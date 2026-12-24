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
    const preflight = t.mock.method(processes, "requireMacNetworkEvidence", async () => {});
    const running = t.mock.method(processes, "macHasDesktop", () => false);
    return { spawn, locate, running, preflight };
}

test("macOS never probes a stale page after the newly launched PID has exited", async (t) => {
    const { spawn } = mockDarwin(t);
    const fetch = t.mock.method(globalThis, "fetch", async () =>
        Response.json([{ type: "page", id: "stale", url: "app://-/index.html" }]),
    );
    const signals = t.mock.method(process, "kill", () => {
        throw new Error("ESRCH");
    });
    await assert.rejects(launchOfficial({}), { issue: "unverified" });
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
        await assert.rejects(launchOfficial(options), { issue: "defaults" });
    running.mock.mockImplementation(() => true);
    await assert.rejects(launchOfficial({}), { issue: "unknownSource" });
    locate.mock.mockImplementation(() => {
        throw new Error("unknown build");
    });
    await assert.rejects(launchOfficial({}), /unknown build/);
    assert.equal(spawn.mock.callCount(), 0);
});

test("a Mac desktop disappearing during discovery never lets a new launch skip preflight", async (t) => {
    const { spawn, running, preflight } = mockDarwin(t);
    running.mock.mockImplementationOnce(() => true);
    await assert.rejects(launchOfficial({}), { issue: "unknownSource" });
    assert.equal(preflight.mock.callCount(), 0);
    assert.equal(spawn.mock.callCount(), 0);
});

test("Mac startup refuses a failed socket probe and rechecks the installation and desktop after it", async (t) => {
    const { spawn, locate, running, preflight } = mockDarwin(t);
    preflight.mock.mockImplementationOnce(async () => {
        throw new Error("missing TCP evidence");
    });
    await assert.rejects(launchOfficial({}), /missing TCP evidence/);
    preflight.mock.mockImplementationOnce(async () => {
        running.mock.mockImplementationOnce(() => true);
    });
    await assert.rejects(launchOfficial({}), { issue: "unknownSource" });
    preflight.mock.mockImplementationOnce(async () => {
        const host = locate.mock.calls[0]?.result;
        assert.ok(host);
        locate.mock.mockImplementationOnce(() => ({ ...host, build: "changed" }));
    });
    await assert.rejects(launchOfficial({}), { issue: "changed" });
    assert.equal(preflight.mock.callCount(), 3);
    assert.equal(spawn.mock.callCount(), 0);
});
