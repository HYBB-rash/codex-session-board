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
import { emptyLedger } from "../../dist/extensions/ledger.js";
import { createBoardService } from "../../dist/extensions/service.js";
import {
    createTaskStore,
    hostEditOperation,
    isTaskConflict,
    localEditOperation,
} from "../../dist/extensions/session-authority/task-store.js";
import { defaults } from "../../dist/extensions/settings.js";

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

function disconnect(host) {
    peers.get(host).peer.kill();
    peers.delete(host);
    desktop.knownHosts();
}

let disconnectAfterCommit = false;
let heldDirectory;
let blockedVersion;
let discardedReads = 0;
let attempts = 0;
let dropReceipt = false;
let published = 0;
const opened = [];
let closed = 0;
const desktop = createDesktopConnection({
    bootstrap: () => ({ catalogHostIds: [...peers.keys()] }),
    sidebar: async (command) => {
        const { kind } = command;
        if (kind === "context") return owner;
        if (kind === "side-chat-links") return { kind: "available", links: [] };
        if (kind === "open") {
            opened.push(command);
            return null;
        }
        assert.equal(kind, "data-home");
        return home;
    },
    async send({ hostId, request: { id, method, params } }) {
        const publishing = method === "command/exec" && params.command.at(-1).endsWith(".json");
        if (publishing) attempts++;
        const result = await peers.get(hostId).call(method, params);
        if (hostId === ssh && heldDirectory && method === "thread/list" && !params.archived) {
            const held = heldDirectory;
            heldDirectory = undefined;
            held.started.resolve();
            await held.release.promise;
            desktop.receive({ type: "mcp-response", hostId, message: { id, result } });
            held.delivered.resolve();
            return;
        }
        if (
            hostId === ssh &&
            blockedVersion &&
            method === "fs/readFile" &&
            params.path.endsWith(blockedVersion)
        ) {
            discardedReads++;
            throw new Error("Withheld task read");
        }
        if (publishing && result.exitCode === 0) {
            published++;
            if (disconnectAfterCommit) {
                disconnectAfterCommit = false;
                disconnect(hostId);
                return;
            }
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
    disconnect(ssh);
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

async function board() {
    const service = createBoardService(desktop, {
        load: async () => ({ records: {}, legacyCachedCards: [] }),
        loadLedger: async () => emptyLedger(),
        settings: async () => ({ ...defaults, taskState: "host" }),
        authority() {},
        closePage() {
            closed++;
        },
        proof() {},
    });
    await service.refresh();
    return service;
}

function saveNote({ id, version, inputVersion, sectionVersion }, note) {
    return { id, version, inputVersion, sectionVersion, note, intent: "save-note" };
}

async function loseSshReceipt(local, id) {
    const name = "Cross-route native receipt";
    await desktop.request(local, "thread/name/set", { threadId: id, name });
    disconnect(clone);
    disconnect(localHostId);
    disconnect(ssh);
    await start(ssh);
    const writer = await board();
    const [sshCard] = writer.snapshot().sessions;
    assert.equal(sshCard?.hostId, ssh);
    assert.equal(sshCard.version, 4);
    assert.equal(sshCard.note, "lost receipt");
    assert.equal(published, 5);
    const edit = saveNote(sshCard, "SSH replay");
    disconnectAfterCommit = true;
    await assert.rejects(writer.update(edit), /连接/);
    assert.equal(disconnectAfterCommit, false);
    return { edit, name };
}

async function replay(local, id) {
    const { edit, name } = await loseSshReceipt(local, id);
    const before = attempts;
    const remote = await target(await start(ssh));
    const restarted = await board();
    const result = await restarted.update(edit);
    assert.equal(result.session.version, edit.version + 1);
    assert.equal(result.session.note, edit.note);
    const anchor = await target(await start(localHostId));
    await restarted.refresh();
    const { sessions, recoveringSessions } = restarted.snapshot();
    assert.deepEqual(
        sessions.map((card) => [card.hostId, card.id]),
        [[localHostId, id]],
    );
    assert.deepEqual(recoveringSessions, []);
    await checkLocalReplay({ id, edit, name, anchor, remote, restarted, before });
}

async function checkLocalReplay({ id, edit, name, anchor, remote, restarted, before }) {
    const sshOperation = await hostEditOperation(remote, edit, id);
    const saved = await tasks.readOperation(anchor, sshOperation);
    assert.equal(saved.committed.note, edit.note);
    const replayed = await restarted.update(edit);
    assert.equal(replayed.session.id, id);
    assert.equal(replayed.session.note, edit.note);
    assert.equal(replayed.session.title, name);
    assert.equal(attempts, before);
    const next = saveNote(replayed.session, "newer local edit");
    const latest = await restarted.update(next);
    assert.ok(await tasks.sharesLedger(anchor, remote));
    const operation = await localEditOperation(anchor, next);
    const receipt = await tasks.readOperation(remote, operation);
    assert.equal(receipt.committed.note, next.note);
    const { session } = await restarted.update(edit);
    assert.equal(session.version, latest.session.version);
    assert.equal(session.note, next.note);
    console.log(
        JSON.stringify({
            thread: id,
            operation: sshOperation.id,
            sshVersion: saved.committed.version,
            latest: session.version,
            replays: 3,
            extraAttempts: attempts - before - 1,
        }),
    );
    assert.equal(attempts, before + 1);
    console.log(
        "PASS SSH lost receipt, same edit replayed over SSH and local, newer decision preserved, no extra publication",
    );
}

async function interruptDirectory(service) {
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    const delivered = Promise.withResolvers();
    heldDirectory = { started, release, delivered };
    const previous = service.refresh();
    await started.promise;
    disconnect(ssh);
    const offline = service.snapshot();
    assert.deepEqual(offline.sessions, []);
    assert.deepEqual(offline.recoveringSessions, []);
    assert.deepEqual(offline.archivedSessions, []);
    assert.equal(
        offline.health.remoteConnections.find((item) => item.hostId === ssh)?.connected,
        false,
    );
    await previous;
    return async () => {
        release.resolve();
        await delivered.promise;
    };
}

function readOnlyCard(service, saved) {
    const first = saved.threadId;
    assert.deepEqual(service.snapshot().recoveringSessions, []);
    const current = service.snapshot().sessions.find((row) => row.threadId === first);
    assert.equal(current?.id, saved.id);
    assert.equal(current.hostId, ssh);
    assert.equal(current.note, saved.note);
    assert.equal(current.version, saved.version);
    assert.equal(current.state, null);
    assert.equal(current.automaticState, undefined);
    assert.equal(current.manual, false);
    assert.notEqual(current.accessId, saved.accessId);
    assert.ok(current.canOpen && current.readOnly);
    assert.equal(current.canArchive, false);
    assert.equal(current.canDefer, false);
    assert.equal(current.priorityRevision, undefined);
    assert.equal(service.nativeSendTarget(ssh, first), undefined);
    return current;
}

async function verifyReadOnlyAccess(service, saved) {
    const visible = readOnlyCard(service, saved);
    assert.deepEqual(await service.request("/api/open", { id: saved.id }), { ok: true });
    assert.equal(closed, 1);
    assert.deepEqual(opened, [
        {
            kind: "open",
            hostId: ssh,
            threadId: saved.threadId,
            accountId: owner.accountId,
            userId: owner.userId,
        },
    ]);
    for (const item of [saved, visible])
        await assert.rejects(service.update(saveNote(item, "forbidden")), /只读|核对/);
    return visible;
}

async function editSibling(service, peer) {
    assert.ok(peer?.canOpen && !peer.readOnly);
    const { session } = await service.update(saveNote(peer, "independent sibling"));
    assert.equal(session.id, peer.id);
    assert.equal(session.version, 1);
    assert.equal(session.note, "independent sibling");
}

async function checkReconnection(first) {
    const second = await createSession(desktop.capture(localHostId), desktop.capture(ssh));
    disconnect(localHostId);
    disconnect(ssh);
    const initial = await start(ssh);
    const service = await board();
    const card = (thread) => service.snapshot().sessions.find((item) => item.threadId === thread);
    const saved = card(first);
    assert.equal(saved.note, "newer local edit");
    assert.equal(saved.version, 6);
    assert.ok(card(second)?.canOpen);
    assert.equal(card(second).version, 0);
    const deliverOld = await interruptDirectory(service);
    const next = await start(ssh);
    assert.notEqual(initial.epoch, next.epoch);
    blockedVersion = `/${first}.${saved.version}.json`;
    await service.refresh();
    assert.equal(discardedReads, 1);
    const before = attempts;
    const visible = await verifyReadOnlyAccess(service, saved);
    assert.equal(attempts, before);
    await editSibling(service, card(second));
    assert.equal(card(second)?.note, "independent sibling");
    assert.equal(card(second).version, 1);
    assert.equal(attempts, before + 1);
    await deliverOld();
    assert.equal(readOnlyCard(service, saved).accessId, visible.accessId);
    blockedVersion = undefined;
    await service.request("/api/refresh", {});
    assert.equal(card(first)?.note, saved.note);
    assert.equal(card(first)?.version, saved.version);
    assert.ok(card(first).canOpen && !card(first).readOnly);
    await assert.rejects(service.update(saveNote(saved, "stale connection")), /更新|变化|变更/);
    assert.equal(card(second)?.note, "independent sibling");
    assert.deepEqual(service.snapshot().recoveringSessions, []);
    assert.equal(attempts, before + 1);
    const siblingVersion = card(second).version;
    return { first, second, version: saved.version, siblingVersion, discardedReads };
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
    await replay(local, id);
    console.log(JSON.stringify(await checkReconnection(id)));
    console.log(
        "PASS SSH old directory ignored, one unreadable record isolated, second edit preserved after recovery",
    );
} finally {
    for (const { peer } of peers.values()) peer.kill();
}
