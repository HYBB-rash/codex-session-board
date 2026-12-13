import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { performance } from "node:perf_hooks";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

assert.deepEqual(Object.keys(networkInterfaces()), ["lo"]);
assert.match(process.cwd(), /^\/tmp\/codex-events\.[a-zA-Z0-9]+$/);
export const home = process.env.CODEX_HOME,
    cwd = `${process.env.HOME}/work`,
    bin = "/usr/lib/chatgpt/resources/codex";
export const start = performance.now(),
    ms = () => Math.round((performance.now() - start) * 100) / 100;
export const log = (op, data = {}) => console.log(JSON.stringify({ ms: ms(), op, ...data }));
export { sleep };
export async function wait(fn, t = 8000) {
    const end = Date.now() + t;
    do {
        const v = await fn();
        if (v) return v;
        await sleep(25);
    } while (Date.now() < end);
    throw Error(`timeout ${fn}`);
}
const codes = new Map();
export function tag(id, prefix = "t") {
    if (!id) return undefined;
    if (!codes.has(id)) codes.set(id, prefix + (codes.size + 1));
    return codes.get(id);
}
export function compact(m) {
    const p = m.params ?? {};
    return {
        method: m.method,
        emittedAtMs: m.emittedAtMs ?? m._meta?.emittedAtMs,
        thread: tag(p.threadId ?? p.thread?.id),
        turn: tag(p.turnId ?? p.turn?.id, "r"),
        status: p.status ?? p.turn?.status ?? p.thread?.status,
        item: p.item?.type,
        request: m.id ?? p.requestId,
        willRetry: p.willRetry,
        watch: p.watchId?.startsWith("lab") ? p.watchId : undefined,
    };
}
export function server(port) {
    const proc = spawn(bin, ["app-server", "--listen", `ws://127.0.0.1:${port}`], { cwd });
    proc.stderr.resume();
    return proc;
}
async function connectTransport(port, receive) {
    let send, close, peer;
    if (port === "ssh" || port === "ssh-cli" || port === "stdio") {
        const remote = port === "ssh-cli" ? `${process.cwd()}/standalone/bin/codex` : bin;
        peer =
            port === "stdio"
                ? spawn(bin, ["app-server", "--stdio"], { cwd })
                : spawn("ssh", ["-F", "ssh.conf", "route-test", remote, "app-server", "--stdio"]);
        peer.stderr.resume();
        createInterface({ input: peer.stdout }).on("line", (l) => receive(JSON.parse(l)));
        send = (m) => peer.stdin.write(`${JSON.stringify(m)}\n`);
        close = () => peer.stdin.end();
    } else {
        const ws = await wait(
            () =>
                new Promise((resolve) => {
                    const w = new WebSocket(`ws://127.0.0.1:${port}`);
                    w.onopen = () => resolve(w);
                    w.onerror = () => resolve(false);
                }),
        );
        ws.onmessage = (e) => receive(JSON.parse(e.data));
        send = (m) => ws.send(JSON.stringify(m));
        close = () => ws.close();
    }
    return { send, close, peer };
}
export async function client(name, port, opt = {}, sink = log, clientName = "event-lab") {
    const pending = new Map(),
        events = [];
    let counter = 0;
    function receive(m) {
        if (m.method) {
            events.push(m);
            sink("event", { who: name, ...compact(m) }, m);
            return;
        }
        const p = pending.get(m.id);
        if (!p) return;
        pending.delete(m.id);
        clearTimeout(p.timer);
        if (m.error) p.reject(Object.assign(Error(m.error.message), { code: m.error.code }));
        else p.resolve(m.result);
    }
    const { send, close, peer } = await connectTransport(port, receive);
    function rpc(method, params = {}) {
        const id = ++counter;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(Error(`RPC timeout ${method}`)), 15000);
            pending.set(id, { resolve, reject, timer });
            send({ id, method, params });
        });
    }
    const init = await rpc("initialize", {
        clientInfo: { name: clientName, version: "1" },
        capabilities: { experimentalApi: true, ...opt },
    });
    assert.equal(init.codexHome, home);
    send({ method: "initialized" });
    const diag = await rpc("server/diagnostics").catch(() => null);
    sink("init", { who: name, process: diag?.process?.id });
    return { name, events, rpc, close, peer, answer: (id, result) => send({ id, result }) };
}
export async function peek(c, id, phase, report = log) {
    const p = { threadId: id };
    const thread = (await c.rpc("thread/read", p)).thread;
    const turn = (
        await c.rpc("thread/turns/list", {
            ...p,
            limit: 1,
            sortDirection: "desc",
            itemsView: "full",
        })
    ).data[0];
    const loaded = (await c.rpc("thread/loaded/list")).data.includes(id);
    const timeline = await c.rpc("thread/timeline/list", { ...p, limit: 8 }).then(
        (page) => ({
            hasMore: !!page.nextCursor,
            entries: page.data.map((x) => [
                x.position,
                x.type,
                tag(x.turnId, "r"),
                x.status ?? x.item?.type,
                x.completedAt,
            ]),
        }),
        (e) => ({ code: e.code, reason: e.message.replaceAll(id, "<id>").slice(0, 120) }),
    );
    const r = {
        timeline,
        phase,
        who: c.name,
        thread: tag(id),
        threadStatus: thread.status,
        loaded,
        turn: tag(turn?.id, "r"),
        status: turn?.status,
        startedAt: turn?.startedAt,
        completedAt: turn?.completedAt,
        error: !!turn?.error,
        items: turn?.items.map((i) => i.type),
        input: turn?.items.filter((i) => i.type === "userMessage").map((i) => tag(i.id, "u")),
        updatedAt: thread.updatedAt,
        mode: thread.historyMode,
    };
    report("read", r);
    return r;
}
export function disk(id, phase) {
    const file = readdirSync(home, { recursive: true }).find((path) =>
        path.endsWith(`${id}.jsonl`),
    );
    if (!file) return log("disk", { phase, thread: tag(id), file: false });
    const items = readFileSync(`${home}/${file}`, "utf8")
        .trim()
        .split("\n")
        .flatMap((l) => {
            try {
                const e = JSON.parse(l);
                return e.type === "event_msg" ? [e.payload.type] : [];
            } catch {
                return ["partial"];
            }
        });
    log("disk", { phase, thread: tag(id), folder: file.split("/")[0], items });
}
export const launch = async (c, props = {}) =>
    (await c.rpc("thread/start", { cwd, ...props })).thread;
export const begin = async (c, threadId, text, props = {}) =>
    (await c.rpc("turn/start", { threadId, input: [{ type: "text", text }], ...props })).turn;

export function toolRequest(q, mode) {
    const args = q
        ? {
              questions: [
                  {
                      header: "Choice",
                      id: "test",
                      question: "Continue?",
                      options: [
                          { label: "Yes", description: "Proceed" },
                          { label: "No", description: "Stop" },
                      ],
                  },
              ],
          }
        : {
              cmd: "echo isolated-test",
              sandbox_permissions: "require_escalated",
              justification: "Run a harmless fixture?",
          };
    const call = {
        type: "function_call",
        name: q ? "request_user_input" : "exec_command",
        id: `tool-${mode}`,
        call_id: `c-${mode}`,
        arguments: JSON.stringify(args),
        status: "completed",
    };
    return call;
}
export const plan = {
    collaborationMode: {
        mode: "plan",
        settings: { model: "gpt-5.4", reasoning_effort: null, developer_instructions: null },
    },
};
