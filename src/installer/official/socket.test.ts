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
        /归属/,
    );
    assert.notEqual(ports[0], ports[1]);
    if (process.platform === "linux") {
        assert.ok(linuxOwnsPort(found.port, process.pid));
        assert.ok(linuxConnectionOwner(process.pid, found.port, ports[0]));
        assert.equal(linuxConnectionOwner(process.pid + 1, found.port, ports[0]), false);
    }
});
