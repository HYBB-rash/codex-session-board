import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { networkInterfaces } from "node:os";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import {
    accountKey,
    createDesktopConnection,
    localHostId,
} from "../../dist/extensions/desktop/connection.js";
import { sha256Hex } from "../../dist/extensions/encoding.js";
import {
    createTaskStore,
    isTaskConflict,
} from "../../dist/extensions/session-authority/task-store.js";

assert.deepEqual(Object.keys(networkInterfaces()), ["lo"]);
assert.match(process.cwd(), /^\/tmp\/enhancer-route\.[a-zA-Z0-9]+$/);
globalThis.window = globalThis;
const ssh = "remote-ssh:shared";
const clone = "remote-ssh:copy";
const binary = "/usr/lib/chatgpt/resources/codex";
const home = process.env.CODEX_HOME;
const owner = { accountId: crypto.randomUUID(), userId: "fixture", sections: [] };
const scope = await sha256Hex(accountKey(owner));
const peers = new Map();

function launch(host) {
    const args = ["app-server", "--listen", "stdio://"];
    if (host === localHostId) return spawn(binary, args);
    const command =
        host === clone
            ? [
                  "unshare",
                  "-cmufp",
                  "--mount-proc",
                  "--keep-caps",
                  "/bin/bash",
                  `${process.cwd()}/clone.sh`,
              ]
            : [binary, ...args];
    return spawn("ssh", ["-F", "ssh.conf", "route-test", ...command]);
}

async function start(host) {
    const peer = launch(host);
    const pending = new Map();
    const send = (message) => peer.stdin.write(`${JSON.stringify(message)}\n`);
    let sequence = 0;
    function call(method, params) {
        const id = ++sequence;
        return new Promise((resolve, reject) => {
            pending.set(id, { resolve, reject });
            send({ id, method, params });
        });
    }
    peers.set(host, { peer, call });
    peer.stderr.pipe(process.stderr, { end: false });
    createInterface({ input: peer.stdout }).on("line", (line) => {
        const { id, result, error } = JSON.parse(line);
        const request = pending.get(id);
        if (!request) return;
        pending.delete(id);
        if (error) request.reject(new Error(error.message));
        else request.resolve(result);
    });
    peer.on("close", () => {
        for (const request of pending.values()) request.reject(new Error(`${host} closed`));
    });
    const { userAgent, codexHome } = await call("initialize", {
        clientInfo: { name: "enhancer-route-probe", version: "1" },
        capabilities: { experimentalApi: true },
    });
    assert.equal(codexHome, home);
    console.log(host, userAgent);
    send({ method: "initialized" });
    desktop.knownHosts();
    return desktop.capture(host);
}

let dropReceipt = false;
let published = 0;
const desktop = createDesktopConnection({
    bootstrap: () => ({ catalogHostIds: [...peers.keys()] }),
    sidebar: async ({ kind }) => {
        assert.equal(kind, "data-home");
        return home;
    },
    async send({ hostId, request: { id, method, params } }) {
        const result = await peers.get(hostId).call(method, params);
        if (
            method === "command/exec" &&
            params.command.at(-1).endsWith(".json") &&
            result.exitCode === 0
        ) {
            published++;
            if (dropReceipt) {
                dropReceipt = false;
                throw new Error("Lost publication receipt");
            }
        }
        desktop.receive({ type: "mcp-response", hostId, message: { id, result } });
    },
});
const tasks = createTaskStore(desktop);
const target = (connection) => tasks.target(connection, scope, owner);
const record = (version, note) => ({ version, note, inputVersion: 0 });

async function createSession(local, remote) {
    const { thread } = await desktop.request(local, "thread/start", { cwd: home });
    const { turn } = await desktop.request(local, "turn/start", {
        threadId: thread.id,
        input: [{ type: "text", text: "Isolated cross-route check" }],
    });
    for (let attempt = 0; attempt < 100; attempt++) {
        const read = await desktop.read(remote, thread.id, true).catch(() => undefined);
        if (read?.turns.some((item) => item.id === turn.id)) return thread.id;
        await delay(50);
    }
    assert.fail("SSH did not read the new local turn");
}

async function compete(a, b, id) {
    const v1 = await tasks.write(a, id, record(1, "local"));
    assert.deepEqual(await tasks.read(b, id, 1), v1);
    const v2 = await tasks.write(b, id, record(2, "ssh"), v1);
    assert.deepEqual(await tasks.read(a, id, 2), v2);
    const race = await Promise.allSettled([
        tasks.write(a, id, record(3, "from local"), v2),
        tasks.write(b, id, record(3, "from SSH"), v2),
    ]);
    assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
    assert.ok(isTaskConflict(race.find((r) => r.status === "rejected").reason));
    const winner = await tasks.read(b, id, 3);
    assert.deepEqual(winner, await tasks.read(a, id, 3));
    await assert.rejects(tasks.write(a, id, record(3, "stale"), v2), isTaskConflict);
    console.log("PASS local v1 and SSH v2 cross-read, one v3 winner, stale rejected");
    return winner;
}

async function reconnect(a, b, id, winner) {
    peers.get(ssh).peer.kill();
    peers.delete(ssh);
    desktop.knownHosts();
    await assert.rejects(tasks.heads(b));
    const current = await target(await start(ssh));
    assert.notEqual(current.connection.epoch, b.connection.epoch);
    await assert.rejects(tasks.heads(b));
    assert.ok(await tasks.sharesLedger(a, current));
    assert.deepEqual(await tasks.read(current, id, 3), winner);
    dropReceipt = true;
    const result = await tasks.write(current, id, record(4, "lost receipt"), winner);
    assert.equal(dropReceipt, false);
    assert.deepEqual(await tasks.read(a, id, 4), result);
    assert.equal(published, 4);
    console.log("PASS old epoch rejected, v3 recovered, lost v4 receipt read back once");
}

try {
    const local = await start(localHostId);
    const remote = await start(ssh);
    const id = await createSession(local, remote);
    const a = await target(local);
    const b = await target(remote);
    assert.ok(await tasks.sharesLedger(a, b));
    const other = await target(await start(clone));
    assert.equal((await desktop.read(other.connection, id, false)).id, id);
    assert.equal(other.id, a.id);
    assert.equal(other.directory, a.directory);
    assert.equal(await tasks.sharesLedger(a, other), false);
    console.log(
        "PASS SSH read local turn, same-path copy with same thread and ledger IDs rejected",
    );
    await reconnect(a, b, id, await compete(a, b, id));
    await tasks.write(other, id, record(1, "independent"));
    assert.equal((await tasks.read(other, id, 1)).note, "independent");
    assert.equal((await tasks.read(a, id, 1)).note, "local");
    assert.equal((await tasks.heads(other)).versions.get(id).sequence, 1);
    assert.equal((await tasks.heads(a)).versions.get(id).sequence, 4);
    console.log("PASS independent ledger v1, original ledger v4");
} finally {
    for (const { peer } of peers.values()) peer.kill();
}
