import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import {
    begin,
    client,
    cwd,
    disk,
    home,
    launch,
    log,
    peek,
    plan,
    sleep,
    toolRequest,
    wait,
} from "./client.mjs";
import { model, scriptModelResponse } from "./native-composer-cdp.mjs";

assert.equal(process.env.MODE, "daemon");
assert.ok(
    readFileSync("/proc/self/mountinfo", "utf8")
        .split("\n")
        .some((row) => row.includes(" /tmp ") && row.includes(" - tmpfs ")),
);
const cli = `${process.cwd()}/standalone/bin/codex`;
const socket = `${home}/app-server-control/app-server-control.sock`;
assert.ok(!existsSync(socket));
const source = spawn(cli, ["app-server", "--listen", "unix://"], { cwd, stdio: "ignore" });
const servers = [],
    readers = [],
    relays = new Map();
const ownerName = "lab-owner";
let stage = "seed";
model.prependListener("request", (req) => {
    const ua = req.headers["user-agent"] ?? "";
    log("provider", {
        stage,
        owner: ua.includes(`${ownerName}; 1`),
        observer: ua.includes("event-lab; 1"),
    });
});
async function relay(remote) {
    const server = createServer((stream) => {
        const args = [cli, "app-server", "proxy"];
        const child = remote
            ? spawn("ssh", ["-F", "ssh.conf", "route-test", ...args])
            : spawn(args[0], args.slice(1));
        relays.set(child, stream);
        child.stderr.resume();
        child.stdout.pipe(stream);
        stream.pipe(child.stdin);
        stream.on("close", () => child.kill());
        child.on("exit", () => {
            relays.delete(child);
            stream.destroy();
        });
    });
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return server.address().port;
}
async function watch(name, port) {
    const c = await client(name, port);
    const methods = {};
    const reader = {
        name,
        events: c.events,
        close: c.close,
        methods,
        rpc(method, params) {
            assert.ok(
                [
                    "thread/loaded/list",
                    "thread/read",
                    "thread/turns/list",
                    "thread/timeline/list",
                ].includes(method),
            );
            methods[method] = (methods[method] ?? 0) + 1;
            return c.rpc(method, params);
        },
    };
    readers.push(reader);
    return reader;
}
async function reconnect(name, port, threadId) {
    const reader = await watch(name, port);
    await sleep(200);
    const received = reader.events.filter(
        (m) => m.params?.threadId === threadId || m.params?.thread?.id === threadId,
    );
    const page = await reader.rpc("thread/loaded/list", { limit: 10 });
    log("bootstrap", {
        who: name,
        stage,
        events: received.map((m) => m.method),
        loaded: page.data.includes(threadId),
        more: !!page.nextCursor,
    });
    await peek(reader, threadId, stage);
    return reader;
}
const done = (c, t) =>
    wait(() => c.events.some((m) => m.method === "turn/completed" && m.params.turn.id === t.id));
async function identity(owner, local) {
    const seed = await launch(owner);
    await done(owner, await begin(owner, seed.id, "first"));
    const info = JSON.parse(
        execFileSync(cli, ["app-server", "daemon", "version"], { timeout: 8000 }),
    );
    log("daemon-version", { version: info.appServerVersion, status: info.status });
    stage = "after-version";
    await done(owner, await begin(owner, seed.id, "version"));
    const test = JSON.parse(
        execFileSync("./node", ["existing-daemon.mjs", "--existing-daemon"], { timeout: 8000 }),
    );
    log("socket-probe", test);
    stage = "after-disconnect";
    await done(owner, await begin(owner, seed.id, "second"));
    const fresh = await launch(owner);
    stage = "new-thread-after-disconnect";
    await done(owner, await begin(owner, fresh.id, "third"));
    const next = await client("new-owner-connection", local, {}, log, ownerName);
    stage = "new-owner-init";
    await done(owner, await begin(owner, fresh.id, "fourth"));
    next.close();
}
function gates() {
    const ask = Promise.withResolvers(),
        finish = Promise.withResolvers();
    let held = false,
        resumed = false;
    scriptModelResponse("lab-choice", [
        async () => {
            held = true;
            log("held");
            await ask.promise;
            return toolRequest(true, "pilot");
        },
        async () => {
            resumed = true;
            log("resumed");
            await finish.promise;
            return {
                id: "reply",
                type: "message",
                role: "assistant",
                content: [{ type: "output_text", text: "ok" }],
            };
        },
    ]);
    return { ask, finish, held: () => held, resumed: () => resumed };
}
async function live(owner, local, proxy, separate, id) {
    stage = "start";
    const { ask, finish, held, resumed } = gates();
    const turn = await begin(owner, id, "lab-choice", plan);
    await wait(held);
    const early = await reconnect("late", local, id);
    for (const c of [proxy, separate]) await peek(c, id, stage);
    early.close();
    await sleep(140);
    stage = "waiting";
    log("ask");
    ask.resolve();
    const request = await wait(() =>
        owner.events.find((m) => m.id != null && m.params?.threadId === id),
    );
    const waiting = await reconnect("wait-join", local, id);
    for (const c of [proxy, separate]) await peek(c, id, stage);
    disk(id, stage);
    stage = "resumed";
    log("answer", { by: owner.name });
    owner.answer(request.id, { answers: { test: { answers: ["Yes"] } } });
    await wait(resumed);
    await sleep(150);
    for (const c of [waiting, proxy, separate]) await peek(c, id, stage);
    waiting.close();
    await sleep(140);
    stage = "completed";
    log("release");
    finish.resolve();
    await done(owner, turn);
}
async function release(owner, local, proxy, separate, id) {
    const after = await reconnect("after", local, id);
    for (const c of [proxy, separate]) await peek(c, id, stage);
    disk(id, stage);
    log("owner-close");
    owner.close();
    await sleep(2700);
    for (const c of [after, proxy]) await peek(c, id, "unloaded");
    stage = "unloaded";
    const last = await reconnect("after-unload", local, id);
    await sleep(150);
    assert.equal(last.events.filter((m) => m.params?.threadId === id).length, 0);
}
function audit(id) {
    for (const c of readers) {
        const seen = c.events.filter(
            (m) => m.params?.threadId === id || m.params?.thread?.id === id,
        );
        log("audit", {
            who: c.name,
            methods: c.methods,
            requests: seen.filter((m) => m.id != null).length,
            details: seen.filter((m) => /^(turn|item)\//.test(m.method)).length,
            statuses: seen
                .filter((m) => m.method === "thread/status/changed")
                .map((m) => m.params.status),
        });
    }
}
async function run() {
    await wait(() => existsSync(socket));
    const local = await relay(false),
        remote = await relay(true);
    const owner = await client("owner", local, {}, log, ownerName);
    await identity(owner, local);
    const proxy = await watch("via-ssh", remote);
    const separate = await watch("independent", "ssh-cli");
    const { id } = await launch(owner, { historyMode: "paginated" });
    await live(owner, local, proxy, separate, id);
    await release(owner, local, proxy, separate, id);
    audit(id);
}
try {
    log("clock", { utc: new Date().toISOString() });
    await run();
    log("end");
} finally {
    for (const reader of readers) reader.close();
    for (const server of servers) server.close();
    for (const [child, stream] of relays) {
        stream.destroy();
        child.kill("SIGKILL");
    }
    source.kill();
    model.closeAllConnections();
    model.close();
}
