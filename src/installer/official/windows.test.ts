import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import test from "node:test";
import {
    powershellString,
    windowsInstance,
    windowsPortOwner,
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
    assert.deepEqual(windowsInstance(snapshot, launch), instance);
    assert.equal(windowsInstance(snapshot, { ...launch, created: "20" }), null);
    assert.equal(windowsInstance(snapshot, { ...launch, binary: "C:\\Other\\ChatGPT.exe" }), null);
    assert.equal(windowsInstance(snapshot, { ...launch, pid: 202 }), null);
    const second = { ...instance, pid: 202 };
    assert.throws(() => windowsInstance({ ...snapshot, instances: [instance, second] }, launch), {
        message: windowsRunningMessage,
    });
});

test("a Windows debug port must belong exclusively to the launched process on IPv4 loopback", () => {
    assert.equal(windowsPortOwner(snapshot, launch.pid), true);
    assert.equal(windowsPortOwner(snapshot, 202), false);
    const wildcard = { ...listener, address: "0.0.0.0" };
    assert.equal(windowsPortOwner({ ...snapshot, listeners: [wildcard] }, launch.pid), false);
    assert.equal(
        windowsPortOwner({ ...snapshot, listeners: [listener, wildcard] }, launch.pid),
        false,
    );
    assert.equal(windowsPortOwner({ ...snapshot, listeners: [] }, launch.pid), false);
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
    const snapshot = windowsSnapshot(address.port);
    assert.equal(windowsPortOwner(snapshot, process.pid), true);
    assert.equal(windowsPortOwner(snapshot, launch.pid), false);
    assert.match(windowsProcessCreated(process.pid) ?? "", /^\d+$/);
});
