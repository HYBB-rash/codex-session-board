import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import {
    begin,
    client,
    cwd,
    home,
    launch,
    log,
    peek,
    plan,
    tag,
    toolRequest,
    wait,
} from "./client.mjs";
import { model, scriptModelResponse } from "./native-composer-cdp.mjs";
import { counts, makeBoard } from "./service.mjs";

const mounts = readFileSync("/proc/self/mountinfo", "utf8").split("\n");
for (const folder of [process.env.HOME, "/tmp"]) {
    assert(mounts.some((x) => x.includes(` ${folder} `) && x.includes(" - tmpfs ")));
}
const cli = `${process.cwd()}/standalone/bin/codex`;
export const socket = `${home}/app-server-control/app-server-control.sock`;
assert(!existsSync(socket));
const start = () => spawn(cli, ["app-server", "--listen", "unix://"], { cwd, stdio: "ignore" });
export let daemon;
export const host = "remote-ssh:fixture";
const children = new Map();
let closing = false;
export const procs = new Map();
const clients = new Set(),
    links = new Set();
export async function relay(remote, address) {
    const server = createServer((stream) => {
        const args = [cli, "app-server", "proxy", ...(address ? ["--sock", address] : [])];
        const child = remote
            ? spawn("ssh", ["-F", "ssh.conf", "route-test", ...args])
            : spawn(cli, args.slice(1));
        children.set(child, stream);
        for (const pipe of [stream, child.stdin, child.stdout])
            pipe.on("error", (error) => {
                if (!closing || !["EPIPE", "ECONNRESET"].includes(error.code)) throw error;
            });
        child.stderr.resume();
        child.stdout.pipe(stream);
        stream.pipe(child.stdin);
        stream.on("close", () => child.kill());
        child.on("exit", () => {
            children.delete(child);
            stream.destroy();
        });
    });
    links.add(server);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return server.address().port;
}
export async function open(name, port) {
    const c = await client(name, port, {}, (op, e) => {
        if (op === "init") procs.set(name, e.process);
    });
    clients.add(c);
    return c;
}
export const finish = async (c, t) =>
    (
        await wait(() =>
            c.events.find((m) => m.method === "turn/completed" && m.params.turn.id === t.id),
        )
    ).params.turn;
export async function live(owner, kind, previous) {
    const prompt = `${owner.name}-fixture-${kind}${previous ? "-next" : ""}`;
    const input = kind === "input";
    const ready = Promise.withResolvers(),
        release = Promise.withResolvers();
    let held = false,
        resumed = false;
    const th = previous
        ? (
              await owner.rpc("thread/resume", {
                  threadId: previous,
                  excludeTurns: true,
                  approvalPolicy: "on-request",
              })
          ).thread
        : await launch(owner, { historyMode: "paginated", approvalPolicy: "on-request" });
    scriptModelResponse(prompt, [
        async () => {
            held = true;
            await ready.promise;
            return toolRequest(input, prompt);
        },
        async () => {
            resumed = true;
            await release.promise;
            return {
                id: "final",
                type: "message",
                role: "assistant",
                content: [{ type: "output_text", text: "ok" }],
            };
        },
    ]);
    const t = await begin(owner, th.id, prompt, input ? plan : {});
    await wait(() => held);
    let request;
    return {
        owner,
        release: () => release.resolve(),
        id: th.id,
        raw: t.id,
        turn: tag(t.id, "r"),
        kind,
        async ask() {
            ready.resolve();
            request = await wait(() =>
                owner.events.find((m) => m.id != null && m.params.threadId === th.id),
            );
            assert.equal(
                request.method,
                input ? "item/tool/requestUserInput" : "item/commandExecution/requestApproval",
            );
            assert.equal(request.params.turnId, t.id);
            log("request", {
                who: owner.name,
                thread: tag(th.id),
                turn: this.turn,
                method: request.method,
            });
        },
        async answer() {
            owner.answer(
                request.id,
                input ? { answers: { test: { answers: ["Yes"] } } } : { decision: "decline" },
            );
            await wait(() => resumed);
        },
        async done() {
            release.resolve();
            assert.equal((await finish(owner, t)).status, "completed");
        },
    };
}
export async function observe(c, row, phase) {
    const r = await peek(c, row.id, phase, () => {});
    const l = await c.rpc("thread/list", {
        modelProviders: [],
        sourceKinds: ["appServer", "cli", "exec", "vscode", "unknown"],
    });
    assert.equal(r.turn, row.turn);
    log("read", {
        phase,
        who: c.name,
        thread: tag(row.id),
        turn: r.turn,
        loaded: r.loaded,
        status: r.threadStatus,
        latest: r.status,
        listed: l.data.find((t) => t.id === row.id)?.status,
        items: r.items,
        ended: !!r.completedAt,
        timeline: r.timeline.entries?.map((e) => e.slice(1, 4)) ?? r.timeline.code,
    });
}

export function close(client) {
    client.close();
    clients.delete(client);
}
export async function restart(name, proxy) {
    const previous = daemon.pid;
    assert(daemon.exitCode !== null || daemon.signalCode !== null);
    daemon = start();
    await wait(() => existsSync(socket));
    const fresh = await open(name, proxy);
    assert.equal(procs.get(name), daemon.pid);
    assert.notEqual(daemon.pid, previous);
    return fresh;
}
export function stateOf(snap, id) {
    const card =
        snap.sessions.find((c) => c.threadId === id) ??
        snap.recoveringSessions.find((c) => c.threadId === id || c.id === id);
    return {
        thread: tag(id),
        state: card?.state ?? (card ? "unclassified" : "missing"),
        reason: card?.reason,
        canDefer: card?.canDefer,
    };
}
export async function snapshot(view, who, phase, rows, notice = false) {
    view.calls.length = 0;
    if (notice) for (const { id } of rows) view.service.notice(host, id);
    await view.service.refresh();
    const snap = view.service.snapshot();
    const cards = rows.map(({ id }) => stateOf(snap, id));
    log("board", { phase, who, cards, calls: counts(view.calls), errors: view.issues.splice(0) });
}
export async function scenario(exercise) {
    try {
        daemon = start();
        log("environment", {
            scenario: process.env.SCENARIO,
            kind: process.env.KIND,
            cliSha256: execFileSync("sha256sum", [cli], { encoding: "utf8" }).split(" ")[0],
            cli: execFileSync(cli, ["--version"], { encoding: "utf8" }).trim(),
            enhancer: JSON.parse(readFileSync("package.json")).version,
            node: process.version,
        });
        await wait(() => existsSync(socket));
        const proxy = await relay(true);
        const owner = await open("shared", await relay(false));
        const reader = await open("ssh", proxy);
        assert.equal(procs.get(owner.name), daemon.pid);
        assert.equal(procs.get(owner.name), procs.get(reader.name));
        const board = makeBoard({ [host]: reader });
        await exercise(owner, reader, board, proxy);
        log("end", { processes: Object.fromEntries(procs) });
    } finally {
        closing = true;
        for (const x of clients) x.close();
        for (const s of links) s.close();
        for (const [child, stream] of children) {
            stream.unpipe(child.stdin);
            stream.destroy();
            child.kill();
        }
        daemon.kill();
        model.closeAllConnections();
        model.close();
    }
}
