import { mkdirSync, writeFileSync } from "node:fs";
import {
    begin,
    client,
    cwd,
    disk,
    launch,
    log,
    peek,
    plan,
    server,
    sleep,
    tag,
    toolRequest,
    wait,
} from "./client.mjs";
import { failModelResponse, model, scriptModelResponse } from "./native-composer-cdp.mjs";
import { makeBoard } from "./service.mjs";

log("clock", { utc: new Date().toISOString() });
const proc = server(19021),
    A = await client("A", 19021),
    O = await client("O", 19021),
    B = await client("B", "stdio"),
    S = await client("S", "ssh");
const reply = {
    id: "out",
    type: "message",
    role: "assistant",
    content: [{ type: "output_text", text: "test" }],
};
function gate(prompt) {
    let started = false;
    const g = Promise.withResolvers();
    scriptModelResponse(prompt, [
        async () => {
            started = true;
            log("provider-held", { prompt });
            await g.promise;
            return reply;
        },
    ]);
    return {
        release: () => {
            log("release", { prompt });
            g.resolve();
        },
        ready: () => wait(() => started),
    };
}
const done = (c, id) =>
    wait(() => c.events.find((m) => m.method === "turn/completed" && m.params.turn.id === id));
async function competing(c, id, phase) {
    try {
        await join(c, id);
        log("other-writer", { phase, outcome: "resumed" });
    } catch (e) {
        log("other-writer", {
            phase,
            outcome: e.message.includes("active writer") ? "active writer" : "other failure",
            code: e.code,
        });
    }
}
const owner = makeBoard({ local: A }),
    other = makeBoard({ local: B }),
    remote = makeBoard({ "remote-ssh:fixture": S });
async function conflict(mode) {
    const t = await launch(A, { historyMode: mode }),
        threadId = t.id;
    log("created", { mode, thread: tag(threadId), sessionMatches: t.sessionId === t.id });
    const g = gate(`probe-${mode}`),
        turn = await begin(A, threadId, `probe-${mode}`);
    await g.ready();
    await sleep(250);
    disk(threadId, "held");
    for (const c of [A, B, S, A, O]) await peek(c, threadId, "held");
    await peek(watcher, threadId, "stable-api");
    await owner.sample("A", "held", threadId);
    if (mode === "legacy") await other.sample("B", "held", threadId);
    else await remote.sample("S", "held", threadId);
    await owner.sample("A", "held-again", threadId);
    await competing(B, threadId, `${mode}-live`);
    const list = await O.rpc("thread/list", {
        includedThreadIds: [threadId],
        modelProviders: [],
        sourceKinds: ["appServer", "cli", "exec", "vscode", "unknown"],
    });
    log("list", { visible: list.data.length, status: list.data[0]?.status });
    log("unsub-after-reads", await O.rpc("thread/unsubscribe", { threadId }));
    g.release();
    await done(A, turn.id);
    await sleep(200);
    disk(threadId, "released");
    for (const c of [A, B, S]) await peek(c, threadId, "released");
    await owner.sample("A", "released", threadId);
    return threadId;
}
const join = async (c, threadId) => {
    const { thread } = await c.rpc("thread/resume", { threadId, excludeTurns: true });
    log("resume", {
        who: c.name,
        thread: tag(threadId),
        status: thread.status,
        returnedTurns: thread.turns.length,
    });
};
const watcher = await client("W", 19021, {
    experimentalApi: false,
    optOutNotificationMethods: ["thread/started"],
});
const extra = [watcher];
async function interactive(mode) {
    const { id } = await launch(A, { approvalPolicy: "on-request" });
    const q = mode === "input";
    const prompt = `fixture-${mode}`;
    const call = toolRequest(q, mode);
    const g = Promise.withResolvers();
    let resumed = false;
    scriptModelResponse(prompt, [
        async () => call,
        async () => {
            resumed = true;
            log("tool-result-at-provider", { mode });
            await g.promise;
            return reply;
        },
    ]);
    const turn = await begin(A, id, prompt, q ? plan : {});
    const request = await wait(() =>
        A.events.find((e) => e.id != null && e.params.threadId === id),
    );
    await sleep(180);
    for (const c of [A, S, B]) await peek(c, id, mode);
    disk(id, mode);
    await owner.sample("A", mode, id);
    await join(O, id);
    await sleep(180);
    log("pending-replay", {
        mode,
        request: request.id,
        received: O.events.some(
            (m) => m.id === request.id && m.method === request.method && m.params.threadId === id,
        ),
    });
    A.answer(request.id, q ? { answers: { test: { answers: ["Yes"] } } } : { decision: "accept" });
    await wait(() => resumed);
    await peek(A, id, "resumed");
    await owner.sample("A", "resumed", id);
    g.resolve();
    await done(A, turn.id);
    await sleep(100);
    await owner.sample("A", "completed", id);
    disk(id, "completed");
}
async function terminal(kind) {
    const { id } = await launch(A);
    const prompt = `finish-${kind}`,
        g = kind === "stop" ? gate(prompt) : null;
    if (!g) failModelResponse(prompt);
    const turn = await begin(A, id, prompt);
    if (g) {
        await g.ready();
        await sleep(170);
        log("interrupt", { turn: tag(turn.id) });
        await A.rpc("turn/interrupt", { threadId: id, turnId: turn.id });
        g.release();
    }
    await done(A, turn.id);
    await sleep(200);
    for (const c of [A, B]) await peek(c, id, kind);
    disk(id, kind);
    await owner.sample("A", kind, id);
}
async function metadata(id) {
    const p = { threadId: id };
    await A.rpc("thread/name/set", { ...p, name: "lab" });
    await sleep(150);
    const turn = await begin(A, id, "new-round");
    await done(A, turn.id);
    await A.rpc("thread/revert", { ...p, beforeTurnId: turn.id });
    await sleep(200);
    await peek(A, id, "revert");
    await A.rpc("thread/archive", p);
    disk(id, "archived");
    await A.rpc("thread/unarchive", p);
    disk(id, "unarchived");
    await sleep(150);
    await peek(O, id, "before-resume");
    await join(O, id);
    await peek(O, id, "after-resume");
    log("unsubscribe", await O.rpc("thread/unsubscribe", p));
    await sleep(2900);
    await peek(O, id, "after-grace");
}
async function continuity() {
    const X = await client("X", 19021),
        Y = await client("Y", 19021);
    extra.push(X, Y);
    const { id } = await launch(X);
    await join(Y, id).catch((e) => log("before-first-input", { code: e.code }));
    const g = gate("held-long");
    const t = await begin(X, id, "held-long");
    await g.ready();
    await sleep(220);
    await join(Y, id);
    Y.close();
    log("observer-left");
    await peek(X, id, "observer-left");
    X.close();
    log("creator-left");
    await sleep(3000);
    await peek(O, id, "no-subscribers");
    await peek(B, id, "no-subscribers");
    const Z = await client("Z", 19021);
    extra.push(Z);
    await sleep(200);
    log("reconnect", { events: Z.events.map((e) => e.method) });
    await peek(Z, id, "reconnect");
    await join(Z, id);
    await sleep(200);
    log("resumed-events", { events: Z.events.map((e) => e.method) });
    await sleep(62000);
    await peek(Z, id, "long");
    await peek(S, id, "long");
    disk(id, "long");
    g.release();
    await done(Z, t.id);
    await sleep(250);
    await peek(Z, id, "long-finished");
    await transferExecutor(Z, id);
}
async function transferExecutor(Z, id) {
    await competing(B, id, "idle");
    await Z.rpc("thread/unsubscribe", { threadId: id });
    await wait(() =>
        A.events.some((m) => m.method === "thread/closed" && m.params.threadId === id),
    );
    await join(B, id);
    const h = gate("held-long");
    const r = await begin(B, id, "second-executor");
    await h.ready();
    await sleep(250);
    for (const c of [B, A, S, B]) await peek(c, id, "second-executor");
    h.release();
    await done(B, r.id);
    await sleep(200);
    await peek(A, id, "second-done");
}
async function crash() {
    const P = server(19022),
        C = await client("C", 19022);
    const { id } = await launch(C);
    const g = gate("crash");
    await begin(C, id, "crash");
    await g.ready();
    await sleep(240);
    await peek(S, id, "alive");
    disk(id, "alive");
    P.kill("SIGKILL");
    await new Promise((r) => P.once("exit", r));
    log("executor-exited");
    g.release();
    await sleep(240);
    await peek(S, id, "dead");
    disk(id, "dead");
    const N = server(19022);
    const R = await client("R", 19022);
    await sleep(200);
    log("restart", { events: R.events.map((e) => e.method) });
    await peek(R, id, "restarted");
    R.close();
    N.kill();
}
async function subscriptions() {
    const { id } = await launch(A);
    const p = { threadId: id };
    const t = await begin(A, id, "prepare");
    await done(A, t.id);
    await sleep(200);
    const r = await begin(O, id, "observer-turn");
    await done(A, r.id);
    await sleep(160);
    log("turn-from-nonsubscriber", {
        thread: tag(id),
        turn: tag(r.id),
        seen: O.events.filter((e) => e.params.turn?.id === r.id).map((e) => e.method),
        unsubscribe: (await O.rpc("thread/unsubscribe", p)).status,
    });
    const wrap = await A.rpc("thread/fork", { threadId: id });
    const fork = wrap.thread.id;
    log("fork", {
        thread: tag(fork),
        unsubscribe: (await A.rpc("thread/unsubscribe", { threadId: fork })).status,
    });
    const path = `${cwd}/watch`;
    mkdirSync(`${path}/nested`, { recursive: true });
    await O.rpc("fs/watch", { watchId: "lab-parent", path });
    writeFileSync(`${path}/nested/a`, "a");
    await sleep(420);
    log("nested-change", {
        seen: O.events.filter((x) => x.params.watchId === "lab-parent").length,
    });
    writeFileSync(`${path}/b`, "b");
    await sleep(420);
    log("direct-change", {
        seen: O.events.filter((x) => x.params.watchId === "lab-parent").length,
    });
    await O.rpc("fs/unwatch", { watchId: "lab-parent" });
    await peek(A, id, "idle-before-archive");
    try {
        await B.rpc("thread/archive", p);
        log("other-archive", { status: "success" });
    } catch (e) {
        log("other-archive", {
            status: e.message.includes("active writer") ? "active writer" : "rejected",
            code: e.code,
        });
    }
    disk(id, "after-other-archive");
}

try {
    const rc = await A.rpc("remoteControl/status/read");
    log("control", { status: rc.status, pairedEnvironment: rc.environmentId !== null });
    await conflict("legacy");
    const second = await conflict("paginated");
    await interactive("input");
    await interactive("approval");
    await terminal("stop");
    await terminal("failure");
    await metadata(second);
    await crash();
    await subscriptions();
    await continuity();
    log("end");
} finally {
    for (const c of [A, O, B, S, ...extra]) c.close();
    proc.kill();
    model.closeAllConnections();
    model.close();
}
