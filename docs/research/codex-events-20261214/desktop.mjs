import { spawn } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { client, cwd, home, log, peek, plan, sleep, tag, toolRequest, wait } from "./client.mjs";
import { connectBoard } from "./dist/compat/client.js";
import {
    connect,
    failModelResponse,
    model,
    modelSeen,
    openNativeWindow,
    scriptModelResponse,
    seedIdentity,
    targets,
    until,
} from "./native-composer-cdp.mjs";

const pages = [];
const methods = [
    "thread/started",
    "thread/status/changed",
    "thread/name/updated",
    "thread/closed",
    "thread/archived",
    "thread/unarchived",
    "thread/reverted",
    "turn/started",
    "turn/completed",
    "item/started",
    "item/completed",
    "fs/changed",
    "serverRequest/resolved",
    "error",
    "thread/readState/changed",
    "project/changed",
];
async function bindClient() {
    const script = document.querySelector('script[type=module][src*="/assets/348410."]');
    const M = (await import(script.src)).__webpack_require__,
        s = M("iDH4").lv().scope;
    const h = s.get(M("l00C").VN, "local"),
        d = M("Dgwo").V(s, "local");
    window.lab = { M, s, d, h, events: [] };
    const L = window.lab;
    L.subs = [];
    L.at = () => Math.round(performance.timeOrigin + performance.now());
    const record = (kind, m) => {
        const p = m.params ?? {};
        L.events.push({
            at: L.at(),
            kind,
            method: m.method,
            host: m.hostId === "local" ? "local" : m.hostId ? "other" : undefined,
            connection: m.state,
            id: p.threadId ?? p.thread?.id,
            turn: p.turnId ?? p.turn?.id,
            status: p.status ?? p.turn?.status,
            item: p.item?.type,
            watch: p.watchId === "lab-watch" ? true : undefined,
        });
    };
    L.record = record;
    window.addEventListener("message", (e) => {
        const m = e.data;
        if (
            e.source === window &&
            e.origin === location.origin &&
            [
                "mcp-notification",
                "codex-app-server-connection-changed",
                "mcp-request",
                "mcp-response",
            ].includes(m?.type)
        )
            record(
                `post:${m.type}`,
                m.type === "mcp-request" && m.request ? { ...m.request, hostId: m.hostId } : m,
            );
    });
}
function watchHost() {
    const L = window.lab,
        { M, s, h } = L;
    L.off = s.watch(({ get }) => {
        const v = get(M("l00C").VN, "local");
        L.events.push({
            at: L.at(),
            kind: "host",
            status: v.status,
            same: v.client === h.client,
        });
    });
}
async function installMirrors(methods) {
    const L = window.lab,
        { record, h, d } = L,
        key = { hostId: "local" };
    const subscribe = async (options) => {
        const req = d.subscribe({ ...options, key });
        const sub = await req;
        L.subs.push(sub, req);
        sub.onRpcBroken(() => L.events.push({ at: L.at(), kind: "broken" }));
    };
    await subscribe({
        type: "notification",
        methods,
        listener: (m) => record("notification", m),
    });
    await subscribe({
        type: "host",
        field: "threadStatuses",
        listener: (rows) =>
            L.events.push({
                at: L.at(),
                kind: "cache",
                size: rows.length,
                rows: rows.map((t) => ({
                    id: t.conversationId,
                    status: t.threadRuntimeStatus,
                    resume: t.resumeState,
                    lastStatus: t.lastTurnStatus,
                    last: t.lastTurnId,
                })),
            }),
    });
    const dia = await d.sendRequest("server/diagnostics", {}).catch(() => null);
    return {
        bridge: window.__officialBridgeInstalled,
        pid: dia?.process?.id,
        ready: h.status,
        rpc: h.client.rpc === d,
        ipc: window.__officialBridgeReceive("codex_desktop:message-for-view", {}),
    };
}
async function page() {
    const p = await until(async () => {
        const ts = await targets();
        return ts.find((x) => !pages.some((p) => p.id === x.id));
    }, "window");
    const c = connect(p);
    pages.push({ ...c, id: p.id });
    await seedIdentity(c);
    await until(
        () => c.evaluate("!!window.__officialBridgeInstalled && !!window.__codexEnhancerHost"),
        "enhancer",
    );
    await c.call(bindClient);
    await c.call(watchHost);
    log("window", await c.call(installMirrors, methods));
    return c;
}
const rpc = (c, method, params = {}) =>
    c.call(
        ([method, params]) => window.lab.d.sendRequest(method, params, { timeoutMs: 6000 }),
        [method, params],
    );
const origin = Date.now();
log("clock", { utc: new Date(origin).toISOString() });
async function dump(phase) {
    for (const [i, c] of pages.entries()) {
        const events = await c.evaluate("window.lab.events.splice(0)");
        for (const { at, id, turn, rows, ...event } of events)
            log("window-event", {
                phase,
                who: i + 1,
                elapsed: at - origin,
                ...event,
                thread: tag(id),
                turn: tag(turn, "r"),
                rows: rows?.map(({ id, last, ...r }) => ({
                    ...r,
                    thread: tag(id),
                    last: tag(last, "r"),
                })),
            });
    }
}
async function read(c, id, phase) {
    const p = { threadId: id };
    const { thread: t, readState } = await rpc(c, "thread/read", p);
    const turn = (await rpc(c, "thread/turns/list", { ...p, limit: 1 })).data[0];
    const tail = await rpc(c, "thread/timeline/list", { ...p, limit: 1 }).then(
        (r) => r.data.map((x) => ({ type: x.type, status: x.status, turn: tag(x.turnId, "r") })),
        () => null,
    );
    log("read", {
        tail,
        revision: tag(readState?.revision, "v"),
        phase,
        who: pages.findIndex((p) => p.evaluate === c.evaluate) + 1,
        thread: tag(id),
        status: t.status,
        turn: tag(turn?.id, "r"),
        turnStatus: turn?.status,
        source: t.source,
        mode: t.historyMode,
    });
}
async function nonInteractive(a) {
    const cmd = spawn("./codex", ["exec", "--skip-git-repo-check", "-C", cwd, "--json", "lab-cli"]);
    let out = "";
    cmd.stdin.end();
    cmd.stdout.on("data", (s) => (out += s));
    cmd.stderr.resume();
    const code = await new Promise((r) => cmd.once("exit", r));
    const rows = out
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((x) => JSON.parse(x));
    const cli = rows.find((t) => t.type === "thread.started")?.thread_id;
    log("exec", { code, thread: tag(cli), events: rows.map((t) => t.type) });
    if (cli) {
        await sleep(650);
        await dump("cli");
        await read(a, cli, "cli");
        for (const kinds of [["cli", "appServer", "vscode"], ["exec"]])
            log("list", {
                kinds,
                n: (
                    await rpc(a, "thread/list", {
                        sourceKinds: kinds,
                        modelProviders: [],
                        includedThreadIds: [cli],
                    })
                ).data.length,
            });
    }
}
async function metadata(a, b, p, threadId) {
    await rpc(b, "thread/name/set", { ...p, name: "changed" });
    const second = await rpc(b, "turn/start", {
        threadId,
        input: [{ type: "text", text: "another" }],
    });
    await sleep(850);
    await read(a, threadId, "window2");
    await dump("window2");
    const revert = await rpc(b, "thread/revert", { threadId, beforeTurnId: second.turn.id }).then(
        () => true,
        () => false,
    );
    log("revert", { revert });
    await sleep(300);
    await dump("revert");
    await read(a, threadId, "after-revert");
    await rpc(a, "thread/archive", p);
    await sleep(350);
    await rpc(a, "thread/unarchive", p);
    await sleep(550);
    await dump("archive");
}
async function firstRound(a, b, threadId) {
    const g = Promise.withResolvers(),
        prompt = "lab-desktop";
    scriptModelResponse(prompt, [
        async () => {
            await g.promise;
            return {
                type: "message",
                role: "assistant",
                id: "lab-reply",
                content: [{ type: "output_text", text: "finished" }],
            };
        },
    ]);
    await rpc(a, "turn/start", { threadId, input: [{ type: "text", text: prompt }] });
    await wait(() => modelSeen.length);
    await sleep(450);
    await read(a, threadId, "held");
    await read(b, threadId, "held");
    await sampleBoard(threadId, "held");
    await dump("held");
    await rpc(a, "fs/watch", { watchId: "lab-watch", path: cwd });
    writeFileSync(`${cwd}/change`, "x");
    await sleep(350);
    await rpc(a, "fs/unwatch", { watchId: "lab-watch" });
    g.resolve();
    await sleep(900);
    await read(b, threadId, "completed");
    await sampleBoard(threadId, "completed");
    await dump("completed");
}
async function waiting(a, mode) {
    const q = mode === "input",
        prompt = `desktop-wait-${mode}`;
    const { thread } = await rpc(a, "thread/start", { cwd, approvalPolicy: "on-request" });
    scriptModelResponse(prompt, [async () => toolRequest(q, mode)]);
    const { turn } = await rpc(a, "turn/start", {
        threadId: thread.id,
        input: [{ type: "text", text: prompt }],
        ...(q ? plan : {}),
    });
    await sleep(900);
    await read(a, thread.id, mode);
    await dump(mode);
    const check = (await rpc(a, "thread/read", { threadId: thread.id })).thread;
    if (check.status.type === "active")
        await rpc(a, "turn/interrupt", { threadId: thread.id, turnId: turn.id });
    await sleep(700);
    await read(a, thread.id, `${mode}-stop`);
    await dump(`${mode}-stop`);
}
async function failed(a) {
    const { thread } = await rpc(a, "thread/start", { cwd });
    const prompt = "desktop-failure";
    failModelResponse(prompt);
    await rpc(a, "turn/start", { threadId: thread.id, input: [{ type: "text", text: prompt }] });
    await sleep(1000);
    await read(a, thread.id, "failure");
    await dump("failure");
}
async function run() {
    const a = await page();
    await a.call(openNativeWindow);
    const b = await page();
    await dump("ready");
    const identity = await rpc(a, "thread/start", { cwd });
    const threadId = identity.thread.id,
        p = { threadId };
    log("start", { thread: tag(threadId) });
    await firstRound(a, b, threadId);
    await metadata(a, b, p, threadId);
    await tui(a, threadId);
    await nonInteractive(a);
    await waiting(a, "input");
    await waiting(a, "approval");
    await failed(a);
    await pages[1].evaluate(
        "window.lab.off();for(const sub of lab.subs)sub[Symbol.dispose]();true",
    );
    await rpc(a, "thread/name/set", { ...p, name: "after-dispose" });
    await sleep(400);
    await dump("disposed");
    await connectionLoss(a);
    log("end");
}
try {
    await run();
} finally {
    for (const c of pages) c.close();
    model.closeAllConnections();
    model.close();
}
function openTui() {
    const child = spawn("python3", [
        "-u",
        "-c",
        String.raw`
import os,pty,struct,termios,fcntl,time,select,sys,signal
pid,fd=pty.fork()
if pid==0:
 os.environ['TERM']='xterm-256color'
 os.execv('./standalone/bin/codex',['./codex','--no-alt-screen','-C',os.environ['HOME']+'/work','unique-interactive-fixture'])
fcntl.ioctl(fd,termios.TIOCSWINSZ,struct.pack('HHHH',40,130,0,0))
start=time.time()
while time.time()-start<38:
 r=select.select([fd,sys.stdin],[],[],.2)[0]
 if sys.stdin in r:
  sys.stdin.readline();break
 if fd in r:
  try: b=os.read(fd,8192)
  except OSError: break

  if b'\x1b[6n' in b: os.write(fd,b'\x1b[1;1R')
  if b'\x1b[c' in b: os.write(fd,b'\x1b[?1;2c')
  if b'\x1b[?u' in b: os.write(fd,b'\x1b[?0u')
try: os.kill(pid,signal.SIGTERM);os.close(fd)
except OSError: pass
`,
    ]);
    child.stdout.resume();
    child.stderr.resume();
    return child;
}
async function inspectCli(a, desktopThread, id, g) {
    const list = await rpc(a, "thread/list", {
        modelProviders: [],
        sourceKinds: ["cli", "vscode", "appServer", "exec", "unknown"],
        useStateDbOnly: true,
    });
    log("tui-directory", {
        revision: tag(list.readStates?.[id]?.revision, "v"),
        id: tag(id),
        found: list.data.map((t) => ({
            thread: tag(t.id),
            source: t.source,
            status: t.status,
        })),
    });
    if (id) {
        await read(a, id, "tui-live");
        await probeDaemon(id, desktopThread);
        await sleep(4500);
        await read(a, id, "tui-still-live");
        await sampleBoard(id, "tui-live");
        await dump("tui-live");
    }
    g.resolve();
    await sleep(1200);
    if (id) {
        await read(a, id, "tui-finished");
        await sampleBoard(id, "tui-done");
        const after = await rpc(a, "thread/list", {
            modelProviders: [],
            sourceKinds: ["cli", "vscode", "appServer"],
            useStateDbOnly: true,
        });
        log("tui-final-row", {
            id: tag(id),
            revision: tag(after.readStates?.[id]?.revision, "v"),
        });
    }
}
async function tui(a, desktopThread) {
    appendFileSync(`${home}/config.toml`, `\n[projects."${cwd}"]\ntrust_level = "trusted"\n`);
    const g = Promise.withResolvers();
    let held = false;
    scriptModelResponse("unique-interactive-fixture", [
        async () => {
            held = true;
            log("tui-held");
            await g.promise;
            return {
                type: "message",
                role: "assistant",
                id: "tui-output",
                content: [{ type: "output_text", text: "finished" }],
            };
        },
    ]);
    const files = () =>
        readdirSync(`${home}/sessions`, { recursive: true }).filter((x) => x.endsWith(".jsonl"));
    const previous = files();
    const child = openTui();
    try {
        await wait(() => held, 18000);
        await sleep(590);
        await dump("tui-before-read");
        const id = await wait(() =>
            files()
                .find((x) => !previous.includes(x))
                ?.slice(-42, -6),
        );
        await inspectCli(a, desktopThread, id, g);
        await dump("tui-done");
    } catch (e) {
        log("tui-error", { code: e.code });
        throw e;
    } finally {
        g.resolve();
        child.stdin.end("quit\n");
    }
}
async function sampleBoard(id, phase) {
    try {
        const b = await connectBoard(
            `${process.env.HOME}/.local/share/codex-enhancer/official/state/session-board`,
        );
        const s = await b.request("/api/sessions");
        const t = s.sessions.find((c) => c.threadId === id);
        const r = s.recoveringSessions?.find((c) => c.threadId === id);
        log("desktop-board", {
            phase,
            id: tag(id),
            state: t?.state ?? (r ? "recovery" : "absent"),
            version: t?.version,
            archive: t?.canArchive,
            previous: r?.lastState,
        });
    } catch (e) {
        log("board-error", { phase, code: e.code });
        throw e;
    }
}
async function probeDaemon(id, desktopThread) {
    const procs = [],
        streams = [];
    const bridge = createServer((stream) => {
        const p = spawn("./standalone/bin/codex", ["app-server", "proxy"]);
        procs.push(p);
        streams.push(stream);
        p.stderr.resume();
        p.stdout.pipe(stream);
        stream.pipe(p.stdin);
        stream.on("close", () => p.kill());
        p.on("exit", () => stream.destroy());
    });
    await new Promise((r) => bridge.listen(0, "127.0.0.1", r));
    let observer;
    try {
        observer = await client("daemon", bridge.address().port);
        await peek(observer, id, "proxy");
        await peek(observer, desktopThread, "from-cli");
    } catch (e) {
        log("daemon-error", { code: e.code });
        throw e;
    } finally {
        observer?.close();
        for (const p of procs) p.kill();
        for (const s of streams) s.destroy();
        bridge.close();
    }
}
async function connectionLoss(a) {
    const pid = (await rpc(a, "server/diagnostics")).process.id;
    if (
        process.cwd() !== "/tmp/codex-events.window" ||
        home !== "/home/tester/.codex" ||
        readlinkSync(`/proc/${pid}/exe`) !== "/usr/lib/chatgpt/resources/codex" ||
        !readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").includes("app-server") ||
        !readFileSync("/proc/1/comm", "utf8").includes("runuser")
    )
        throw Error("requires isolated desktop container");
    const loaded = await rpc(a, "thread/loaded/list");
    for (const threadId of loaded.data)
        if ((await rpc(a, "thread/read", { threadId })).thread.status.type === "active")
            throw Error("fixture still active");
    log("disconnect", { pid });
    process.kill(pid, "SIGTERM");
    await sleep(6200);
    await dump("disconnect");
    for (const [i, c] of pages.entries())
        log("new-client", {
            who: i + 1,
            ...(await c.evaluate(
                `(async()=>{const {M,s,h}=lab,now=s.get(M('l00C').VN,'local');return {status:now.status,same:now.client===h.client,pid:now.status==='ready'?(await now.client.rpc.sendRequest('server/diagnostics',{})).process.id:null}})()`,
            )),
        });
}
