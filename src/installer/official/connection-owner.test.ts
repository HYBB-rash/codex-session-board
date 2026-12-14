import assert from "node:assert/strict";
import { once } from "node:events";
import { createConnection, createServer } from "node:net";
import { test } from "node:test";
import { ownsLoopbackConnection } from "./connection-owner.js";
import { linuxConnectionOwner, linuxOwnsPort } from "./linux-process.js";

test("the established client socket needs the reverse tuple from the original server", () => {
    const client = { pid: process.pid, local: 30000, remote: 30001 };
    const server = { pid: process.pid + 1, local: client.remote, remote: client.local };
    const owns = (peers: (typeof client)[], local?: number) =>
        ownsLoopbackConnection(peers, server.pid, server.local, local);
    assert.ok(owns([client, server], client.local));
    assert.ok(owns([client, server]));
    assert.ok(!owns([client, server], 30002));
    assert.ok(!owns([client]));
    assert.ok(!owns([client, { ...server, pid: server.pid + 1 }]));
    assert.ok(!owns([{ ...client, pid: server.pid }, server]));
    assert.ok(!owns([client, server, server]));
    assert.ok(!owns([client, server, { ...client, local: 30002 }]));
});

test("Linux ties a real loopback listener and both connected descriptors to kernel socket inodes", {
    skip: process.platform !== "linux",
}, async (t) => {
    const server = createServer().listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const { port } = address;
    assert.ok(linuxOwnsPort(port, process.pid));
    assert.ok(!linuxOwnsPort(port, process.pid + 1));
    assert.ok(!linuxConnectionOwner(process.pid, port));
    const client = createConnection(port, "127.0.0.1");
    t.after(() => client.destroy());
    await once(client, "connect");
    assert.ok(client.localPort);
    assert.ok(linuxConnectionOwner(process.pid, port, client.localPort));
    assert.ok(!linuxConnectionOwner(process.pid + 1, port, client.localPort));
    assert.ok(!linuxConnectionOwner(process.pid, port, port));
});
