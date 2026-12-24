import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { connect } from "./attach.js";
import { linuxConnectionOwner, linuxOwnsPort } from "./linux-process.js";

test("the actual WebSocket client port must pair with the server, even with a second connection", async (context) => {
    const server = createServer();
    const ports: number[] = [];
    context.after(() => server.close());
    server.on("upgrade", (request, socket) => {
        const key = request.headers["sec-websocket-key"];
        const accept = createHash("sha1")
            .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
            .digest("base64");
        ports.push(request.socket.remotePort ?? 0);
        socket.on("error", () => socket.destroy());
        socket.once("data", () => socket.destroy());
        socket.write(
            `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
        );
        context.after(() => socket.destroy());
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const found = server.address();
    assert.ok(found && typeof found !== "string");
    const endpoint = `ws://127.0.0.1:${found.port}/devtools/page/main`;
    const first = await connect(endpoint, 2000, (local) => local === ports[0]);
    context.after(() => first.close());
    await assert.rejects(
        connect(endpoint, 2000, (local) => local === ports[0]),
        { reason: "ownership" },
    );
    assert.notEqual(ports[0], ports[1]);
    if (process.platform === "linux") {
        assert.ok(linuxOwnsPort(found.port, process.pid));
        assert.ok(linuxConnectionOwner(process.pid, found.port, ports[0]));
        assert.equal(linuxConnectionOwner(process.pid + 1, found.port, ports[0]), false);
    }
});

test("retiring a CDP socket bounds an unanswered close without closing another page on the same endpoint", async (t) => {
    const server = createServer();
    const ports: number[] = [];
    const ended = new Set<number>();
    t.after(() => server.close());
    server.on("upgrade", (request, socket) => {
        const local = request.socket.remotePort;
        assert.ok(local);
        ports.push(local);
        const key = request.headers["sec-websocket-key"];
        const token = createHash("sha1")
            .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
            .digest("base64");
        socket.on("error", () => socket.destroy());
        socket.on("end", () => ended.add(local));
        socket.on("close", () => ended.add(local));
        socket.resume();
        socket.write(
            `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${token}\r\n\r\n`,
        );
        t.after(() => socket.destroy());
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const found = server.address();
    assert.ok(found && typeof found !== "string");
    const endpoint = `ws://127.0.0.1:${found.port}/devtools/page/one`;
    const opened: number[] = [];
    const open = (slot: number) =>
        connect(endpoint, 2500, (p) => {
            opened[slot] = p;
            return true;
        });
    const [first, other] = await Promise.all([open(0), open(1)]);
    t.after(() => other.close());
    assert.equal(new Set(ports).size, 2);
    assert.deepEqual([...ports].sort(), [...opened].sort());
    first.close();
    await assert.rejects(first.call("Runtime.enable"), { reason: "disconnected" });
    await t.waitFor(() => assert.equal(ended.size, 1), { timeout: 2300 });
    const [retired, active] = opened;
    assert.ok(retired && ended.has(retired));
    assert.ok(active && !ended.has(active));
    const bad: number[] = [];
    await assert.rejects(
        connect(endpoint, 2500, (p) => {
            bad.push(p);
            return false;
        }),
        { reason: "ownership" },
    );
    assert.equal(bad.length, 1);
    await t.waitFor(() => assert.ok(ended.has(bad[0] ?? -1)), { timeout: 2300 });
    assert.ok(!ended.has(active));
    other.close();
    await t.waitFor(() => assert.ok(ended.has(active)), { timeout: 2300 });
});
