import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { Agent, WebSocket } from "undici";
import "./client.mjs";

assert.equal(process.env.MODE, "daemon");
assert.deepEqual(process.argv.slice(2), ["--existing-daemon"]);
assert.equal(process.platform, "linux");
const home = `${homedir()}/.codex`;
assert.equal(process.env.CODEX_HOME ?? home, home);
const advertised = `${home}/app-server-control/app-server-control.sock`;
const target = realpathSync(advertised);
for (const path of [dirname(advertised), dirname(target), target]) {
    const s = statSync(path);
    assert.equal(s.uid, process.getuid());
    assert.equal(s.mode & 0o077, 0);
}
assert.ok(statSync(target).isSocket());
const { sha256, standalone } = JSON.parse(
    readFileSync(new URL("receipts/inventory.json", import.meta.url), "utf8"),
);
const socket = createConnection(target);
const deadline = AbortSignal.timeout(5000);
const next = (target, type) => once(target, type, { signal: deadline });
await next(socket, "connect");
const check = spawn(
    "python3",
    [
        "-IB",
        "-c",
        `
import hashlib, os, socket, struct, sys
with socket.socket(fileno=0) as peer:
    pid, uid, _ = struct.unpack('3i', peer.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
    if uid != os.getuid():
        sys.exit(1)
    with open(f'/proc/{pid}/exe', 'rb') as exe:
        if hashlib.file_digest(exe, 'sha256').hexdigest() != sys.argv[1]:
            sys.exit(1)
    print(pid)
`,
        sha256.standalone,
    ],
    { stdio: [socket, "pipe", "ignore"] },
);
let peer = "";
check.stdout.on("data", (s) => {
    peer += s;
});
const [exit] = await next(check, "close");
assert.equal(exit, 0);
const pid = Number(peer);
const dispatcher = new Agent({ connect: (_, ready) => queueMicrotask(() => ready(null, socket)) });
const ws = new WebSocket("ws://localhost/", { dispatcher });
let id = 0;
async function read(method, params = {}) {
    ws.send(JSON.stringify({ id: ++id, method, params }));
    for (;;) {
        const [event] = await next(ws, "message");
        const m = JSON.parse(event.data);
        if (m.method || m.id !== id) continue;
        if (m.error) throw Error(`${method} failed (${m.error.code})`);
        return m.result;
    }
}
try {
    await next(ws, "open");
    const init = await read("initialize", {
        clientInfo: { name: "event-lab", version: "1" },
        capabilities: {
            experimentalApi: true,
            optOutNotificationMethods: ["thread/started", "thread/name/updated"],
        },
    });
    assert.ok(init.codexHome === home);
    const serverVersion = init.userAgent.match(/\/(\S+)/)?.[1];
    assert.ok(serverVersion === standalone.split(" ")[1]);
    ws.send(JSON.stringify({ method: "initialized" }));
    assert.ok((await read("server/diagnostics")).process.id === pid);
    const { data } = await read("thread/loaded/list", { limit: 1 });
    assert.ok(Array.isArray(data) && data.length <= 1 && data.every((x) => typeof x === "string"));
    const closing = next(ws, "close");
    ws.close();
    const [closed] = await closing;
    console.log(
        JSON.stringify({
            at: new Date().toISOString(),
            standalone,
            serverVersion,
            sameUid: true,
            executableMatches: true,
            sameHome: true,
            peerMatchesDiagnostics: true,
            loadedListShape: true,
            limit: 1,
            cleanClose: closed.wasClean,
            closeCode: closed.code,
        }),
    );
} finally {
    socket.destroy();
    await dispatcher.destroy();
}
