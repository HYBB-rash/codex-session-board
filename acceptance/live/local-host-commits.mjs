import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdir, readFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { accountKey, createDesktopConnection } from "../../dist/extensions/desktop/connection.js";
import { sha256Hex } from "../../dist/extensions/encoding.js";
import { emptyLedger } from "../../dist/extensions/ledger.js";
import { createBoardService } from "../../dist/extensions/service.js";
import {
    createTaskStore,
    isTaskConflict,
    localEditOperation,
} from "../../dist/extensions/session-authority/task-store.js";
import { defaults } from "../../dist/extensions/settings.js";

const home = process.env.CODEX_HOME;
assert.deepEqual(Object.keys(networkInterfaces()), ["lo"]);
assert.match(process.cwd(), /^\/tmp\/enhancer-local\.[a-zA-Z0-9]+$/);
assert.match(home, /^\/home\/[^/]+\/enhancer-local\.[a-zA-Z0-9]+$/);
assert.deepEqual(await readdir(home), []);
globalThis.window = globalThis;
const owner = { accountId: crypto.randomUUID(), userId: "fixture", sections: [] };
const scope = await sha256Hex(accountKey(owner));
const ledger = `${home}/enhancer-tasks-v2-${scope}`;
const title = "[待审阅]【进行中】 User-owned title";
const processes = new Set();

async function start() {
    const peer = spawn("/usr/lib/chatgpt/resources/codex", ["app-server", "--listen", "stdio://"]);
    processes.add(peer);
    const pending = new Map();
    const send = (message) => peer.stdin.write(`${JSON.stringify(message)}\n`);
    let sequence = 0;
    function call(method, params) {
        const id = ++sequence;
        const request = Promise.withResolvers();
        pending.set(id, request);
        send({ id, method, params });
        return request.promise;
    }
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
        processes.delete(peer);
        for (const request of pending.values()) request.reject(new Error("App Server closed"));
    });
    const { userAgent, codexHome } = await call("initialize", {
        clientInfo: { name: "enhancer-local-probe", version: "1" },
        capabilities: { experimentalApi: true },
    });
    assert.equal(codexHome, home);
    console.log(peer.pid, userAgent);
    send({ method: "initialized" });
    async function stop() {
        const exited = once(peer, "exit");
        peer.kill();
        await exited;
    }
    return { call, stop, pid: peer.pid };
}

async function createSession() {
    const { call, stop } = await start();
    const { thread } = await call("thread/start", { cwd: home });
    const threadId = thread.id;
    const { turn } = await call("turn/start", {
        threadId,
        input: [{ type: "text", text: "Isolated local authority check" }],
    });
    for (let attempt = 0; attempt < 100; attempt++) {
        const read = await call("thread/read", { threadId, includeTurns: true }).catch(
            () => undefined,
        );
        if (read?.thread.turns.some((item) => item.id === turn.id)) {
            await call("thread/name/set", { threadId, name: title });
            await stop();
            return threadId;
        }
        await delay(50);
    }
    assert.fail("No native first turn");
}

const publications = [];
const renames = [];
const ready = new Set();
const gate = Promise.withResolvers();
let contested;
let lost;
let failRead;

async function relay(peer, method, params) {
    if (method === "thread/name/set") renames.push(peer.pid);
    if (method === "fs/readFile" && params.path === failRead) {
        failRead = undefined;
        throw new Error("Readback unavailable");
    }
    const file = method === "command/exec" ? params.command.at(-1) : undefined;
    if (!file?.endsWith(".json")) return peer.call(method, params);
    if (file === contested) {
        ready.add(peer.pid);
        if (ready.size === 2) gate.resolve();
        await gate.promise;
    }
    const result = await peer.call(method, params);
    publications.push({ pid: peer.pid, file, exit: result.exitCode });
    if (file === lost && result.exitCode === 0) {
        lost = undefined;
        failRead = `${ledger}/${file}`;
        throw new Error("Publication receipt lost");
    }
    return result;
}

function connectBoard(peer, pageSize = defaults.pageSize) {
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: ["local"] }),
        async sidebar({ kind }) {
            if (kind === "context") return owner;
            if (kind === "data-home") return home;
            if (kind === "side-chat-links") return { kind: "available", links: [] };
            assert.fail(kind);
        },
        async send({ hostId, request: { id, method, params } }) {
            const result = await relay(peer, method, params);
            desktop.receive({ type: "mcp-response", hostId, message: { id, result } });
        },
    });
    const service = createBoardService(desktop, {
        load: async () => ({ records: {}, legacyCachedCards: [] }),
        loadLedger: async () => emptyLedger(),
        settings: async () => ({ ...defaults, pageSize, taskState: "host" }),
        authority() {},
        proof() {},
    });
    return { service, desktop };
}

async function board(threadId) {
    const peer = await start();
    const { service, desktop } = connectBoard(peer);
    await service.refresh();
    const current = () => service.snapshot().sessions.find((card) => card.id === threadId);
    assert.equal(current()?.title, title);
    return { ...peer, current, service, desktop };
}

function defer({ id, version, inputVersion, sectionVersion, canDefer }, note) {
    assert.equal(canDefer, true);
    return { id, version, inputVersion, sectionVersion, note, intent: "defer", deferReason: note };
}

async function compete(threadId) {
    const a = await board(threadId);
    const b = await board(threadId);
    await Promise.all([a.service.refresh(), b.service.refresh()]);
    const version = a.current().version;
    assert.equal(b.current().version, version);
    contested = `${threadId}.${version + 1}.json`;
    const outcomes = await Promise.allSettled(
        [a, b].map(({ service, current, pid }) =>
            service.update(defer(current(), `decision ${pid}`)),
        ),
    );
    assert.equal(ready.size, 2);
    const winner = outcomes.find((result) => result.status === "fulfilled");
    assert.ok(winner);
    assert.ok(isTaskConflict(outcomes.find((result) => result !== winner).reason));
    assert.equal(
        publications.filter(({ file, exit }) => file === contested && exit === 0).length,
        1,
    );
    for (const { service, current } of [a, b]) {
        await service.refresh();
        assert.equal(current().version, version + 1);
        assert.equal(current().state, "deferred");
        assert.equal(current().note, winner.value.session.note);
    }
    const edit = defer(a.current(), "lost receipt");
    lost = `${threadId}.${version + 2}.json`;
    await assert.rejects(a.service.update(edit), /Publication receipt lost/);
    assert.equal(lost, undefined);
    assert.equal(failRead, undefined);
    await Promise.all([a.stop(), b.stop()]);
    return edit;
}

async function readOperation(desktop, edit) {
    const store = createTaskStore(desktop);
    const target = await store.target(desktop.capture("local"), scope, owner);
    const operation = await localEditOperation(target, edit);
    const { committed, latest } = await store.readOperation(target, operation);
    assert.equal(committed.note, edit.note);
    assert.equal(committed.version, edit.version + 1);
    assert.deepEqual(latest, committed);
    for (const other of [
        { source: "chatgpt" },
        { scope: await sha256Hex(accountKey({ ...owner, accountId: "other" })) },
        { scope: await sha256Hex(accountKey({ ...owner, userId: "other" })) },
        { ledger: crypto.randomUUID() },
        { id: crypto.randomUUID() },
    ]) {
        await assert.rejects(
            store.readOperation(target, { ...operation, ...other }),
            isTaskConflict,
        );
    }
    return operation.id;
}

async function replay(edit) {
    const file = `${ledger}/${edit.id}.${edit.version + 1}.json`;
    const saved = await readFile(file, "utf8");
    const before = publications.length;
    const restarted = await board(edit.id);
    const operation = await readOperation(restarted.desktop, edit);
    assert.equal(JSON.parse(saved).operation, operation);
    const submit = () => restarted.service.update({ ...edit });
    const pair = await Promise.all([submit(), submit()]);
    for (const { session } of [...pair, await submit()]) {
        assert.equal(session.version, edit.version + 1);
        assert.equal(session.note, edit.note);
    }
    assert.equal(publications.length, before);
    assert.equal(await readFile(file, "utf8"), saved);
    const { thread } = await restarted.call("thread/read", {
        threadId: edit.id,
        includeTurns: true,
    });
    assert.equal(thread.name, title);
    assert.deepEqual(renames, []);
    console.log(
        JSON.stringify({
            thread: edit.id,
            title,
            operation,
            publications,
            replays: 3,
            extraWrites: 0,
        }),
    );
}

async function waitForFirstMessage(desktop, threadId, turnId) {
    const local = desktop.capture("local");
    for (let attempt = 0; attempt < 150; attempt++) {
        const page = await desktop.list(local, false, null, 100);
        if (page.data.some(({ id }) => id === threadId)) {
            const thread = await desktop.read(local, threadId, true);
            assert.equal(thread.id, threadId);
            const [first] = thread.turns;
            const messages = first?.items.filter(({ type }) => type === "userMessage");
            if (messages?.length) {
                assert.equal(first.id, turnId);
                assert.equal(first.status, "inProgress");
                assert.equal(messages.length, 1);
                return;
            }
        }
        await delay(100);
    }
    assert.fail("First message did not reach the local directory");
}

async function verifyDirectoryPages(peer, desktop, first) {
    const ids = new Set([first]);
    for (const text of ["Second", "Third"]) {
        const { thread } = await peer.call("thread/start", { cwd: home });
        const input = [{ type: "text", text }];
        const { turn } = await peer.call("turn/start", { threadId: thread.id, input });
        await waitForFirstMessage(desktop, thread.id, turn.id);
        ids.add(thread.id);
    }
    assert.equal(ids.size, 3);
    const connection = desktop.capture("local");
    for (const size of [1, 2, 3]) {
        const found = [];
        const cursors = new Set();
        let cursor = null;
        do {
            const page = await desktop.list(connection, false, cursor, size);
            assert(page.data.length <= size);
            found.push(...page.data.map((row) => row.id));
            cursor = page.nextCursor;
            assert(!cursors.has(cursor) && cursors.size <= ids.size);
            cursors.add(cursor);
        } while (cursor);
        assert.equal(found.length, ids.size);
        assert.deepEqual(new Set(found), ids);
        const { service } = connectBoard(peer, size);
        await service.refresh();
        const { health, sessions, recoveringSessions } = service.snapshot();
        assert.equal(health.scanComplete, true, health.error);
        const active = [...sessions, ...recoveringSessions];
        assert.equal(active.length, ids.size);
        assert.deepEqual(new Set(active.map(({ id }) => id)), ids);
        console.log(
            JSON.stringify({
                size,
                pages: cursors.size,
                found: found.length,
                active: active.length,
            }),
        );
    }
}

async function verifyFirstSend() {
    const peer = await start();
    const { service, desktop } = connectBoard(peer);
    const { thread } = await peer.call("thread/start", { cwd: home });
    const threadId = thread.id;
    async function refresh(expected) {
        await service.refresh();
        const { health, sessions, recoveringSessions, archivedSessions } = service.snapshot();
        assert.equal(health.scanComplete, true, health.error);
        assert.deepEqual(
            [...sessions, ...recoveringSessions].map(({ id }) => id),
            expected,
        );
        assert.deepEqual(archivedSessions, []);
        return sessions[0];
    }
    await refresh([]);
    await assert.rejects(
        peer.call("turn/start", { threadId, input: [{ type: "text" }] }),
        /missing field `text`/,
    );
    await refresh([]);
    const input = [{ type: "text", text: "Isolated directory check" }];
    const { turn } = await peer.call("turn/start", { threadId, input });
    await waitForFirstMessage(desktop, threadId, turn.id);
    const card = await refresh([threadId]);
    assert.equal(card?.state, "in_progress");
    assert.equal((await refresh([threadId]))?.version, card.version);
    console.log(
        JSON.stringify({ threadId, turnId: turn.id, state: card.state, version: card.version }),
    );
    await verifyDirectoryPages(peer, desktop, threadId);
}

try {
    if (process.argv[2] === "--directory") await verifyFirstSend();
    else await replay(await compete(await createSession()));
} finally {
    for (const peer of processes) peer.kill();
}
