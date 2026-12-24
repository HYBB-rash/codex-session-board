import assert from "node:assert/strict";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createConnection, createServer } from "node:net";
import test from "node:test";
import { ownsLoopbackConnection } from "./connection-owner.js";
import {
    windowsHostOwner,
    windowsOwnerMatches,
    windowsProcessCreated,
    windowsSnapshot,
} from "./windows.js";

test("Windows ownership requires the current user SID and interactive login session", () => {
    const owner = { sid: "S-1-5-21-1001", session: 2 };
    assert.ok(windowsOwnerMatches(owner, owner));
    for (const other of [
        { ...owner, sid: "S-1-5-21-1002" },
        { ...owner, session: 3 },
        { sid: "", session: 2 },
        { ...owner, session: 0 },
    ])
        assert.ok(!windowsOwnerMatches(owner, other));
    assert.ok(!windowsOwnerMatches({ ...owner, session: 0 }, { ...owner, session: 0 }));
    assert.equal(windowsProcessCreated(Number.NaN), null);
    assert.throws(() => windowsSnapshot(65536), { issue: "tcpPort" });
});

test("Windows resolves the client and server halves of a real loopback connection", {
    skip: process.platform !== "win32",
}, async (t) => {
    const server = createServer().listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const client = createConnection(address.port, "127.0.0.1");
    t.after(() => client.destroy());
    await once(client, "connect");
    const { peers } = windowsSnapshot(address.port);
    assert.ok(ownsLoopbackConnection(peers, process.pid, address.port, client.localPort));
    assert.ok(!ownsLoopbackConnection(peers, process.pid + 1, address.port, client.localPort));
});

test("Windows binds a launch to the same signed installation, session, TCP listener and pair", {
    skip: process.arch !== "x64",
}, (t) => {
    const env = process.env;
    process.env = { ...env, SystemRoot: "C:\\Windows" };
    t.after(() => {
        process.env = env;
    });
    const load = createRequire(__filename);
    const host = load("./windows-host.js") as typeof import("./windows-host.js");
    const commands = load("node:child_process") as typeof import("node:child_process");
    const owner = { sid: "S-1-5-21-1001", session: 2 };
    const launch = {
        pid: 5100,
        created: "241",
        startedAt: new Date().toISOString(),
        appDir: "C:\\WindowsApps",
        binary: "C:\\WindowsApps\\ChatGPT.exe",
        build: "build",
        dataDir: "C:\\default",
    };
    const instance = {
        ...owner,
        ...launch,
        command: `"${launch.binary}" --remote-debugging-port=0 --remote-debugging-address=127.0.0.1 `,
    };
    const listener = { pid: launch.pid, address: "127.0.0.1" };
    const client = { pid: process.pid, local: 32000, remote: 32001 };
    const server = { pid: launch.pid, local: 32001, remote: 32000 };
    const snapshot = {
        ...owner,
        instances: [instance],
        listeners: [listener],
        peers: [client, server],
    };
    let current = snapshot;
    t.mock.method(host, "windowsBuild", () => ({ ...launch, alias: null }));
    const probe = t.mock.method(commands, "execFileSync", () => JSON.stringify(current));
    const check = () => windowsHostOwner(launch, server.local, true, client.local);
    assert.ok(check());
    assert.ok(!windowsHostOwner({ ...launch, build: "previous" }));
    assert.ok(!windowsHostOwner({ ...launch, dataDir: "C:\\other" }));
    const expectReject = (changed: Partial<typeof snapshot>, reason: string) => {
        current = { ...snapshot, ...changed };
        const failures: string[] = [];
        const previous = probe.mock.callCount();
        assert.equal(
            windowsHostOwner(launch, server.local, true, client.local, (why) => failures.push(why)),
            false,
        );
        assert.equal(probe.mock.callCount(), previous + 1);
        assert.deepEqual(failures, [reason]);
    };
    expectReject({ session: 3 }, "user-session");
    expectReject({ sid: "S-1-5-21-1002" }, "user-session");
    expectReject({ instances: [] }, "process-count");
    expectReject({ instances: [instance, instance] }, "process-count");
    expectReject({ instances: [{ ...instance, created: "242" }] }, "process-birth");
    expectReject({ instances: [{ ...instance, binary: "other" }] }, "process-image");
    for (const extra of [
        "--no-sandbox",
        '"--user-data-dir=C:\\alternate"',
        '"--no-sandbox"',
        "--extra",
        '"--remote-debugging-address=0.0.0.0"',
    ]) {
        const other = { ...instance, command: `${instance.command} ${extra}` };
        expectReject({ instances: [other] }, "process-arguments");
    }
    expectReject({ listeners: [listener, { ...listener, address: "::1" }] }, "listener-count");
    expectReject({ listeners: [{ ...listener, address: "::" }] }, "listener-address");
    expectReject({ listeners: [{ ...listener, pid: 5101 }] }, "listener-owner");
    expectReject({ peers: [client, { ...server, pid: 5101 }] }, "connection-owner");
    expectReject({ peers: [{ ...client, pid: process.pid + 1 }, server] }, "connection-owner");
});

test("owner lookup failure records the originating PowerShell process and refuses the very same sample", {
    skip: process.arch !== "x64",
}, (t) => {
    const load = createRequire(__filename);
    const commands = load("node:child_process") as typeof import("node:child_process");
    const env = process.env;
    process.env = { ...env, SystemRoot: "C:Windows" };
    t.after(() => {
        process.env = env;
    });
    const launch = {
        pid: 8890,
        created: "birth",
        startedAt: new Date().toISOString(),
        build: "release",
        dataDir: "private",
        binary: "private",
        appDir: "private",
    };
    const query = {
        probePid: 1234,
        targetPid: 8891,
        candidates: 2,
        hasCommand: false,
        failure: "not-found",
    };
    const response = { ownerError: { ...query, command: "private", sid: "private" } };
    const run = t.mock.method(commands, "execFileSync", () => JSON.stringify(response));
    const reasons: unknown[] = [];
    assert.equal(
        windowsHostOwner(launch, 35001, false, undefined, (why, detail) =>
            reasons.push([why, detail]),
        ),
        false,
    );
    assert.equal(run.mock.callCount(), 1);
    assert.deepEqual(reasons, [["process-owner-query", { source: "GetOwnerSid", ...query }]]);
    response.ownerError.failure = "private";
    assert.throws(() => windowsSnapshot(35001), { issue: "processDetails" });
});
