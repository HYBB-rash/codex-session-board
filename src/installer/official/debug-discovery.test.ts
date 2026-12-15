import assert from "node:assert/strict";
import { linkSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { findCodexPages, parsePort, readPort, stopOfficial } from "./launch.js";

test("an active port file must be fresh, unlinked and decimal", (t) => {
    const root = mkdtempSync(join(tmpdir(), "enhancer-active-port-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const stale of ["0xface", "0", "042", "-10", "1.0", "1e4", "80\n/unexpected"])
        assert.equal(parsePort(stale), null);
    const file = join(root, "DevToolsActivePort");
    writeFileSync(file, "45678\r\n/devtools/browser/b36f0-12\r\n", { mode: 0o600 });
    const now = Date.now();
    assert.equal(readPort(root, new Date(now - 10000).toISOString()), 45678);
    utimesSync(file, 0, 0);
    assert.equal(readPort(root, new Date(now).toISOString()), null);
    assert.equal(readPort(root, "invalid"), null);
    linkSync(file, join(root, "shared"));
    assert.equal(readPort(root), null);
});

test("discovery rejects redirects, cross-target URLs, duplicate targets and oversized replies", async (t) => {
    const port = 35000;
    const endpoint = `ws://127.0.0.1:${port}/devtools/page/`;
    const page = {
        type: "page",
        id: "abc",
        url: "app://-/index.html#chat",
        webSocketDebuggerUrl: `${endpoint}abc`,
    };
    let targets: unknown[] = [page];
    const fetch = t.mock.method(globalThis, "fetch", async () => Response.json(targets));
    assert.equal((await findCodexPages(port)).length, 1);
    assert.equal(fetch.mock.calls[0]?.arguments[1]?.redirect, "error");
    targets = [page, page];
    assert.deepEqual(await findCodexPages(port), []);
    for (const suffix of ["other", "abc?test", "abc#fragment", "a/../abc", "%61bc"]) {
        targets = [{ ...page, webSocketDebuggerUrl: endpoint + suffix }];
        assert.deepEqual(await findCodexPages(port), []);
    }
    targets = [{ ...page, id: "../abc", webSocketDebuggerUrl: `${endpoint}../abc` }];
    assert.deepEqual(await findCodexPages(port), []);
    targets = [page, "x".repeat(1024 * 1024)];
    assert.deepEqual(await findCodexPages(port), []);
});

test("stopping the enhancer does not signal the user's host", async (t) => {
    const kill = t.mock.method(process, "kill", () => false);
    assert.equal(await stopOfficial(), false);
    assert.equal(kill.mock.callCount(), 0);
});

test("an exception during discovery is distinct from an empty list without retrying or logging URLs", async (t) => {
    const failures: string[] = [];
    const read = () => findCodexPages(35000, (reason) => failures.push(reason));
    const fetch = t.mock.method(globalThis, "fetch", async () => Response.json([]));
    assert.deepEqual(await read(), []);
    assert.deepEqual(failures, []);
    fetch.mock.mockImplementation(async () => {
        throw new DOMException("private", "TimeoutError");
    });
    assert.deepEqual(await read(), []);
    assert.deepEqual(failures, ["TimeoutError"]);
    assert.equal(fetch.mock.callCount(), 2);
});

test("Mac target discovery releases its own HTTP socket even when the server requests keep-alive", {
    skip: process.platform !== "darwin",
}, async (t) => {
    const { createServer } = await import("node:http");
    const { once } = await import("node:events");
    const policies: string[] = [];
    let ended = 0;
    const server = createServer((request, response) => {
        policies.push(request.headers.connection ?? "");
        request.socket.once("end", () => {
            ended++;
        });
        response.writeHead(200, { Connection: "keep-alive", "Content-Type": "application/json" });
        response.end("[]");
    });
    t.after(() => {
        server.closeAllConnections();
        server.close();
    });
    server.keepAliveTimeout = 30000;
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const faults: string[] = [];
    assert.deepEqual(await findCodexPages(address.port, (reason) => faults.push(reason)), []);
    assert.deepEqual(faults, []);
    await t.waitFor(() => assert.equal(ended, 1), { timeout: 1600 });
    assert.deepEqual(policies, ["close"]);
});
