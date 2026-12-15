import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createConnection, createServer } from "node:net";
import test from "node:test";
import { debugArguments } from "./host-integrity.js";
import {
    macDescriptorsMatch,
    macProcessStart,
    macSocketOwner,
    mappedExecutable,
    netstatAgrees,
    requireMacNetworkEvidence,
} from "./mac-process.js";

const binary = "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT";
const birth = "Fri Dec  4 21:30:56 2026";
const command = `501 220 ${birth} ${binary} ${debugArguments.join(" ")}`;

test("macOS requires the correct process group, user, profile, mapped file and birth", () => {
    assert.equal(macProcessStart(command, binary, 220, 501), birth);
    assert.equal(macProcessStart(command, binary, 221, 501), null);
    assert.equal(macProcessStart(command, binary, 220, 502), null);
    assert.equal(macProcessStart(`${command} --no-sandbox`, binary, 220, 501), null);
    assert.equal(macProcessStart(`${command} --other`, binary, 220, 501), null);
    assert.equal(macProcessStart("", binary, 220, 501), null);
    const listing = `p220\nftxt\ni5\nn${binary}\nftxt\ni6\nn/other`;
    assert.ok(mappedExecutable(listing, binary, "5"));
    assert.ok(!mappedExecutable(listing, binary, "6"));
});

test("macOS checks every network family and both established socket owners", () => {
    const netstat = "tcp4 0 0 127.0.0.1.10100 *.* LISTEN";
    const lsof = `p220\nu501\nf8\ntIPv4\nn127.0.0.1:10100\nTST=LISTEN\nf9\ntIPv4\nn127.0.0.1:10100->127.0.0.1:10200\nTST=ESTABLISHED\np${process.pid}\nu501\nf12\ntIPv4\nn127.0.0.1:10200->127.0.0.1:10100\nTST=ESTABLISHED`;
    const owns = (tcp = netstat, files = lsof) =>
        netstatAgrees(tcp, 10100) && macDescriptorsMatch(files, 220, 501, 10100, true, 10200);
    assert.ok(owns());
    for (const extra of ["tcp6 0 0 ::1.10100 *.* LISTEN", "tcp46 0 0 *.10100 *.* LISTEN"])
        assert.ok(!owns(`${netstat}\n${extra}`));
    assert.ok(!owns(netstat.replace("127.0.0.1", "*")));
    assert.ok(!owns(netstat, lsof.replace("p220", "p221")));
    assert.ok(!owns(netstat, lsof.replace("u501", "u502")));
    assert.ok(!owns(netstat, lsof.replace("->127.0.0.1:10200", "->127.0.0.1:10201")));
});

test("one macOS TCP row cannot vouch for a second process holding a listening descriptor", {
    skip: !process.getuid?.(),
}, (t) => {
    const commands = createRequire(__filename)(
        "node:child_process",
    ) as typeof import("node:child_process");
    const uid = process.getuid?.();
    const network = `,state,\nDesktop.220,,\ntcp4 127.0.0.1:10100<->*:*,Listen,\ntcp4 127.0.0.1:10100<->127.0.0.1:10200,Established,\nnode.${process.pid},,\ntcp4 127.0.0.1:10200<->127.0.0.1:10100,Established,\n`;
    const listener = (pid: number) => `p${pid}\nu${uid}\nf8\ntIPv4\nn127.0.0.1:10100\nTST=LISTEN\n`;
    let files = `${listener(220)}f9\ntIPv4\nn127.0.0.1:10100->127.0.0.1:10200\nTST=ESTABLISHED\np${process.pid}\nu${uid}\nf12\ntIPv4\nn127.0.0.1:10200->127.0.0.1:10100\nTST=ESTABLISHED\n`;
    t.mock.method(commands, "execFileSync", (program: string) => {
        if (program.endsWith("/lsof")) return files;
        return program.endsWith("/nettop") ? network : "";
    });
    assert.ok(macSocketOwner(220, 10100, false));
    assert.ok(macSocketOwner(220, 10100, true, 10200));
    files += listener(221);
    const failed: string[] = [];
    const report = (reason: string) => failed.push(reason);
    assert.ok(!macSocketOwner(220, 10100, false, undefined, report));
    assert.ok(!macSocketOwner(220, 10100, true, 10200, report));
    assert.deepEqual(failed, ["listener-count", "listener-count"]);
});

test("macOS reports actual loopback listener and connected peer ownership", {
    skip: process.platform !== "darwin",
}, async (t) => {
    const server = createServer().listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    assert.ok(macSocketOwner(process.pid, address.port, false));
    const accepted = once(server, "connection");
    const client = createConnection(address.port, "127.0.0.1");
    t.after(() => client.destroy());
    await Promise.all([once(client, "connect"), accepted]);
    assert.ok(macSocketOwner(process.pid, address.port, true, client.localPort));
});

test("an empty macOS TCP report requires a full network table and cannot rely on lsof alone", {
    skip: !process.getuid?.(),
}, (t) => {
    const commands = createRequire(__filename)(
        "node:child_process",
    ) as typeof import("node:child_process");
    const lsof = `p220\nu${process.getuid?.()}\nf8\ntIPv4\nn127.0.0.1:10100\nTST=LISTEN`;
    let network = "";
    let netstat = "";
    t.mock.method(commands, "execFileSync", (program: string) => {
        if (program.endsWith("/lsof")) return lsof;
        return program.endsWith("/nettop") ? network : netstat;
    });
    assert.ok(!macSocketOwner(220, 10100, false));
    network = ",state,\nDesktop.220,,\ntcp4 127.0.0.1:10100<->*:*,Listen,\n";
    assert.ok(macSocketOwner(220, 10100, false));
    netstat = "tcp4 0 0 127.0.0.1.10100 *.* LISTEN\ntcp6 0 0 ::1.10100 *.* LISTEN";
    assert.ok(!macSocketOwner(220, 10100, false));
    netstat = "";
    network += "tcp6 ::1.10100<->*.*,Listen,\n";
    assert.ok(!macSocketOwner(220, 10100, false));
});

test("Mac preflight can see both loopback families and refuses the second listener", {
    skip: process.platform !== "darwin",
}, async (t) => {
    await requireMacNetworkEvidence();
    const first = createServer().listen(0, "127.0.0.1");
    t.after(() => first.close());
    await once(first, "listening");
    const address = first.address();
    assert.ok(address && typeof address !== "string");
    const { port } = address;
    const other = createServer().listen({ host: "::1", ipv6Only: true, port });
    t.after(() => other.close());
    await once(other, "listening");
    assert.ok(!macSocketOwner(process.pid, port, false));
});

test("Mac matches an independent host and refuses a different listener or client port", {
    skip: process.platform !== "darwin",
}, async (t) => {
    const host = spawn(
        process.execPath,
        [
            "-e",
            `
        const server = require('node:net').createServer(() => process.send('accepted'));
        server.listen(0,'127.0.0.1',() => process.send(server.address().port));
        process.on('disconnect', () => process.exit(0));
    `,
        ],
        { stdio: ["ignore", "ignore", "inherit", "ipc"] },
    );
    t.after(() => {
        if (host.connected) host.disconnect();
    });
    const [port] = await once(host, "message", { signal: AbortSignal.timeout(5000) });
    const pid = host.pid;
    assert.ok(pid && typeof port === "number");
    assert.ok(macSocketOwner(pid, port, false));
    assert.ok(!macSocketOwner(process.pid, port, false));
    const accepted = once(host, "message", { signal: AbortSignal.timeout(5000) });
    const client = createConnection(port, "127.0.0.1");
    t.after(() => client.destroy());
    await Promise.all([once(client, "connect"), accepted]);
    assert.ok(client.localPort);
    assert.ok(macSocketOwner(pid, port, true, client.localPort));
    assert.ok(!macSocketOwner(pid, port, true, client.localPort + 1));
    assert.ok(!macSocketOwner(pid, port, true));
});
