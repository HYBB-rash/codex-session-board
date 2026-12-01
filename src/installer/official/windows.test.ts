import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import test from "node:test";
import {
    powershellString,
    windowsDebugInstance,
    windowsProcessCreated,
    windowsRunningMessage,
    windowsSnapshot,
} from "./windows.js";

const launch = {
    pid: 101,
    binary: "C:\\Program Files\\WindowsApps\\Codex\\ChatGPT.exe",
    created: "10",
};
const instance = { ...launch, binary: launch.binary.toLowerCase() };
const listener = { pid: launch.pid, address: "127.0.0.1" };
const snapshot = { instances: [instance], listeners: [listener] };

test("a Windows launch must identify the sole desktop process by executable, PID and creation time", () => {
    const match = (identity: Partial<typeof launch> = {}) =>
        windowsDebugInstance(snapshot, { ...launch, ...identity });
    assert.deepEqual(match(), instance);
    assert.equal(match({ created: "20" }), null);
    assert.equal(match({ binary: "C:\\Other\\ChatGPT.exe" }), null);
    assert.equal(match({ pid: 202 }), null);
    const second = { ...instance, pid: 202 };
    assert.throws(
        () => windowsDebugInstance({ ...snapshot, instances: [instance, second] }, launch),
        {
            message: windowsRunningMessage,
        },
    );
});

test("a Windows debug port must belong exclusively to the launched process on IPv4 loopback", () => {
    const match = (listeners: (typeof snapshot)["listeners"]) =>
        windowsDebugInstance({ ...snapshot, listeners }, launch);
    assert.deepEqual(match([listener]), instance);
    assert.equal(match([{ ...listener, pid: 202 }]), null);
    const wildcard = { ...listener, address: "0.0.0.0" };
    assert.equal(match([wildcard]), null);
    assert.equal(match([listener, wildcard]), null);
    assert.equal(match([]), null);
});

test("a Windows launcher path remains literal in PowerShell", () => {
    assert.equal(
        powershellString("C:\\用户资料\\O'Neil $test.ps1"),
        "'C:\\用户资料\\O''Neil $test.ps1'",
    );
});

test("Windows reports the real owner of an IPv4 loopback listener", {
    skip: process.platform !== "win32",
}, async (context) => {
    const server = createServer().listen(0, "127.0.0.1");
    context.after(() => server.close());
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const { listeners } = windowsSnapshot(address.port);
    const created = windowsProcessCreated(process.pid) ?? "";
    assert.match(created, /^\d+$/);
    const current = { pid: process.pid, binary: process.execPath, created };
    assert.deepEqual(windowsDebugInstance({ instances: [current], listeners }, current), current);
    assert.equal(windowsDebugInstance({ instances: [instance], listeners }, launch), null);
});
