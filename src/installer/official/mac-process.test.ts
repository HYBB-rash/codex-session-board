import assert from "node:assert/strict";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createConnection, createServer } from "node:net";
import test from "node:test";
import { debugArguments } from "./host-integrity.js";
import {
    macLoopbackOwner,
    macProcessStart,
    macSocketOwner,
    mappedExecutable,
} from "./mac-process.js";

const binary = "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT";
const birth = "Fri Dec  4 21:30:56 2026";
const command = `501 220 ${birth} ${binary} ${debugArguments.join(" ")}`;

test("macOS requires the correct process group, user, profile, mapped file and birth", () => {
    assert.equal(macProcessStart(command, binary, 220, 501), birth);
    assert.equal(macProcessStart(command, binary, 221, 501), null);
    assert.equal(macProcessStart(command, binary, 220, 502), null);
    assert.equal(macProcessStart(`${command} --no-sandbox`, binary, 220, 501), null);
    assert.equal(macProcessStart("", binary, 220, 501), null);
    const listing = `p220\nftxt\ni5\nn${binary}\nftxt\ni6\nn/other`;
    assert.ok(mappedExecutable(listing, binary, "5"));
    assert.ok(!mappedExecutable(listing, binary, "6"));
});

test("macOS checks every network family and both established socket owners", () => {
    const netstat = "tcp4 0 0 127.0.0.1.10100 *.* LISTEN";
    const lsof = `p220\nu501\nf8\ntIPv4\nn127.0.0.1:10100\nTST=LISTEN\nf9\ntIPv4\nn127.0.0.1:10100->127.0.0.1:10200\nTST=ESTABLISHED\np${process.pid}\nu501\nf12\ntIPv4\nn127.0.0.1:10200->127.0.0.1:10100\nTST=ESTABLISHED`;
    const owns = (tcp = netstat, files = lsof) =>
        macLoopbackOwner(tcp, files, 220, 501, 10100, true, 10200);
    assert.ok(owns());
    for (const extra of ["tcp6 0 0 ::1.10100 *.* LISTEN", "tcp46 0 0 *.10100 *.* LISTEN"])
        assert.ok(!owns(`${netstat}\n${extra}`));
    assert.ok(!owns(netstat.replace("127.0.0.1", "*")));
    assert.ok(!owns(netstat, lsof.replace("p220", "p221")));
    assert.ok(!owns(netstat, lsof.replace("u501", "u502")));
    assert.ok(!owns(netstat, lsof.replace("->127.0.0.1:10200", "->127.0.0.1:10201")));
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
    const client = createConnection(address.port, "127.0.0.1");
    t.after(() => client.destroy());
    await once(client, "connect");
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
    t.mock.method(commands, "execFileSync", (program: string, args: string[]) => {
        if (program.endsWith("/lsof")) return lsof;
        return args.includes("-p") ? "" : network;
    });
    assert.ok(!macSocketOwner(220, 10100, false));
    network = "tcp4 0 0 127.0.0.1.10100 *.* LISTEN";
    assert.ok(macSocketOwner(220, 10100, false));
    network += "\ntcp6 0 0 ::1.10100 *.* LISTEN";
    assert.ok(!macSocketOwner(220, 10100, false));
});
