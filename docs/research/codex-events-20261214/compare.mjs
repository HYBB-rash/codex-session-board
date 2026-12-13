import assert from "node:assert/strict";
import { begin, client, disk, launch, log, ms, server, sleep, tag, wait } from "./client.mjs";
import { model, scriptModelResponse } from "./native-composer-cdp.mjs";
import { counts, makeBoard } from "./service.mjs";

const ssh = process.env.MODE === "compare-ssh",
    host = ssh ? "remote-ssh:fixture" : "local";
const current = "board",
    hybrid = "hybrid",
    only = "events";
const strategies = [current, only, hybrid],
    history = [],
    reads = [],
    jobs = new Map(),
    observed = new Map();
const truth = [];
let accept = false,
    muted = false;
const marker = (name) => {
    log("phase", { name });
};
function state(strategy, id, turn, status, archive) {
    const key = strategy + id;
    const row = { strategy, id: tag(id), turn: tag(turn, "r"), status, archive };
    if (JSON.stringify(row) === observed.get(key)) return;
    observed.set(key, JSON.stringify(row));
    const time = ms();
    history.push({ ...row, time });
    log("projection", { ...row, time });
}
function stage(label, id, status) {
    const s = { label, id: tag(id), status, time: ms() };
    truth.push(s);
    log("stimulus", s);
    return s;
}
function setTurn(s, t) {
    s.turn = tag(t.id, "r");
    log("identity", { label: s.label, turn: s.turn });
}
function projectSignal(m, id, p) {
    if (m.method === "turn/started") {
        last.set(id, p.turn.id);
        state(only, id, p.turn.id, "in_progress");
    }
    if (m.method === "thread/status/changed" && p.status.type === "active" && last.has(id))
        state(only, id, last.get(id), p.status.activeFlags.length ? "blocked" : "in_progress");
    if (m.method === "turn/completed")
        state(only, id, p.turn.id, p.turn.status === "completed" ? "review" : "blocked");
}
const peer = await client("primary", ssh ? "ssh" : "stdio", {}, (_kind, e, m) => {
    if (!m) return;
    const p = m.params,
        id = p.threadId ?? p.thread?.id;
    if (!accept) return;
    log("signal", { muted, ...e });
    if (muted) return;
    if (m.method === "fs/changed" && board.service.taskChanged(host, p.watchId, p.changedPaths))
        void board.service.refresh();
    if (!id) return;
    const side = ["thread/status/changed", "turn/started", "turn/completed"].includes(m.method);
    if (side || ["thread/archived", "thread/unarchived", "item/completed"].includes(m.method))
        board.service.notice(host, id, side);
    if (m.method === "turn/started") void board.service.refresh();
    projectSignal(m, id, p);
    if (side || m.method === "thread/started") dirty(id);
});
const processB = server(19022),
    other = await client("external", 19022, {}, () => {}),
    last = new Map();
const linkedReads = [],
    linkedJobs = new Set();
const observer = await client("B-observer", 19022, {}, (_, e, m) => {
    if (!m || !accept) return;
    log("observer-signal", e);
    if (m.method !== "thread/status/changed") return;
    const id = m.params.threadId;
    if (linkedJobs.has(id)) return;
    linkedJobs.add(id);
    sleep(65)
        .then(async () => {
            linkedJobs.delete(id);
            await targeted(id, "linked", async (method, p) =>
                measured(observer, linkedReads, method, p),
            );
        })
        .catch((e) => {
            log("failure", { code: e.code });
            process.exitCode = 1;
        });
});
const board = makeBoard({ [host]: peer });
board.service.subscribe((s) => {
    for (const c of s.sessions) state(current, c.threadId, c.archiveTurnId, c.state, c.canArchive);
    for (const c of s.recoveringSessions) state(current, c.threadId, undefined, "recovery", false);
});
const primaryRead = (method, p) => measured(peer, reads, method, p);
async function measured(c, calls, method, params) {
    const call = { ms: ms(), method, archived: params.archived };
    calls.push(call);
    const value = await c.rpc(method, params);
    call.bytes = Buffer.byteLength(JSON.stringify(value));
    call.dt = ms() - call.ms;
    return value;
}
const known = new Map(),
    pending = new Set();
function classify(b, t, end) {
    let result = "recovery";
    if (t.status === "inProgress" && b.status.type === "active")
        result = b.status.activeFlags.length ? "blocked" : "in_progress";
    if (
        b.status.type !== "active" &&
        end?.type === "turnCompleted" &&
        end.turnId === t.id &&
        end.status === t.status
    )
        result = t.status === "completed" ? "review" : "blocked";
    return result;
}
async function targeted(id, strategy = hybrid, get = primaryRead) {
    const p = { threadId: id };
    const a = (await get("thread/read", p)).thread;
    const t = (await get("thread/turns/list", { ...p, itemsView: "summary", limit: 1 })).data[0];
    if (!t) return;
    const end =
        t.status === "inProgress"
            ? null
            : (await get("thread/timeline/list", { ...p, limit: 1 })).data[0];
    const { thread: b, readState } = await get("thread/read", p);
    if (JSON.stringify(a.status) !== JSON.stringify(b.status)) {
        if (strategy === hybrid) pending.add(id);
        return;
    }
    if (strategy === hybrid)
        known.set(id, JSON.stringify([b.updatedAt, b.status, readState?.revision]));
    const result = classify(b, t, end);
    if (strategy === hybrid) {
        if (result === "recovery") pending.add(id);
        else pending.delete(id);
    }
    state(strategy, id, t.id, result);
}
function dirty(id) {
    if (jobs.has(id)) return;
    const job = sleep(65).then(() => {
        jobs.delete(id);
        return targeted(id);
    });
    jobs.set(id, job);
    job.catch((e) => {
        log("failure", { code: e.code });
        process.exitCode = 1;
    });
}
async function audit(all = false) {
    for (const archived of [false, true]) {
        const r = await primaryRead("thread/list", {
            archived,
            limit: 100,
            sortKey: "updated_at",
            sourceKinds: ["cli", "vscode", "appServer"],
            modelProviders: [],
            useStateDbOnly: true,
        });
        assert.equal(r.nextCursor, null);
        if (archived) continue;
        for (const t of r.data)
            if (
                all ||
                pending.has(t.id) ||
                known.get(t.id) !==
                    JSON.stringify([t.updatedAt, t.status, r.readStates?.[t.id]?.revision])
            )
                dirty(t.id);
    }
}
function costs(name, from, to) {
    for (const strategy of name === "external" ? [...strategies, "linked"] : strategies) {
        const calls = (
            strategy === current
                ? board.calls
                : strategy === hybrid
                  ? reads
                  : strategy === "linked"
                    ? linkedReads
                    : []
        ).filter((c) => c.ms >= from && c.ms < to);
        const life = calls.filter((c) =>
            ["thread/read", "thread/turns/list", "thread/timeline/list"].includes(c.method),
        );
        const latency = life.map((c) => c.dt).sort((a, b) => a - b);
        log("cost", {
            name,
            strategy,
            from,
            to,
            n: calls.length,
            methods: counts(calls),
            life: life.length,
            lifeBytes: life.reduce((a, c) => a + c.bytes, 0),
            lifeMs: latency.map((n) => +n.toFixed(2)),
        });
    }
}
const reply = {
    id: "fixture",
    type: "message",
    role: "assistant",
    content: [{ type: "output_text", text: "ok" }],
};
const done = (c, id) =>
    wait(() => c.events.some((e) => e.method === "turn/completed" && e.params.turn.id === id));
const gates = Array.from({ length: 3 }, () => Promise.withResolvers());
function step(idx, item) {
    return async () => {
        log("at-provider", { idx });
        gates[idx].seen = true;
        await gates[idx].promise;
        return item;
    };
}
scriptModelResponse("compare-local", [
    step(0, {
        type: "function_call",
        id: "qa",
        call_id: "qa",
        name: "request_user_input",
        arguments: JSON.stringify({
            questions: [
                {
                    header: "Choice",
                    id: "q",
                    question: "Go?",
                    options: [
                        { label: "Yes", description: "Go" },
                        { label: "No", description: "Stop" },
                    ],
                },
            ],
        }),
        status: "completed",
    }),
    step(1, reply),
]);
scriptModelResponse("compare-external", [step(2, reply)]);
const timers = [];
async function activeStages(id) {
    const start = stage("send", id, "in_progress");
    const t = await begin(peer, id, "compare-local", {
        collaborationMode: {
            mode: "plan",
            settings: { model: "gpt-5.4", reasoning_effort: null, developer_instructions: null },
        },
    });
    setTurn(start, t);
    await wait(() => gates[0].seen);
    await sleep(4400);
    setTurn(stage("wait", id, "blocked"), t);
    gates[0].resolve();
    const req = await wait(() =>
        peer.events.find((m) => m.method === "item/tool/requestUserInput"),
    );
    await sleep(4450);
    setTurn(stage("answer", id, "in_progress"), t);
    peer.answer(req.id, { answers: { q: { answers: ["Yes"] } } });
    await wait(() => gates[1].seen);
    await sleep(4400);
    setTurn(stage("finish", id, "review"), t);
    gates[1].resolve();
    await done(peer, t.id);
    await sleep(4600);
    disk(id, "finished");
}
async function externalStages() {
    const x = await launch(other);
    const f = stage("other-start", x.id, "in_progress");
    const u = await begin(other, x.id, "compare-external");
    setTurn(f, u);
    await wait(() => gates[2].seen);
    await sleep(12500);
    disk(x.id, "held");
    setTurn(stage("other-end", x.id, "review"), u);
    gates[2].resolve();
    await done(other, u.id);
    await sleep(12500);
    disk(x.id, "finished");
}
function reportOutcomes(end) {
    for (const [i, s] of truth.entries()) {
        const stop = truth[i + 1]?.time ?? end;
        for (const strategy of s.label.startsWith("other-")
            ? [...strategies, "linked"]
            : strategies) {
            const changes = history.filter(
                (e) =>
                    e.strategy === strategy && e.id === s.id && e.time >= s.time && e.time < stop,
            );
            const match = changes.find((e) => e.turn === s.turn && e.status === s.status);
            log("outcome", {
                ...s,
                strategy,
                delay: match ? +(match.time - s.time).toFixed(2) : null,
                last: changes.at(-1)?.status ?? null,
                changes: changes.length,
            });
        }
    }
}
async function run() {
    log("clock", { host, utc: new Date().toISOString() });
    const { id } = await launch(peer);
    const seed = await begin(peer, id, "warmup");
    await done(peer, seed.id);
    await sleep(250);
    await board.service.refresh();
    await audit(true);
    await sleep(500);
    last.set(id, seed.id);
    state(only, id, seed.id, "review");
    accept = true;
    const idle = ms();
    marker("idle");
    timers.push(
        setInterval(() => void board.service.refresh(), 4000),
        setInterval(() => void audit(), 12000),
    );
    await sleep(24500);
    const active = ms();
    marker("active");
    await activeStages(id);
    const gap = ms();
    marker("gap");
    await simulateGap(id);
    const foreign = ms();
    marker("external");
    await externalStages();
    timers.forEach(clearInterval);
    await sleep(450);
    const end = ms();
    accept = false;
    for (const [name, from, to] of [
        ["idle", idle, active],
        ["active", active, gap],
        ["gap", gap, foreign],
        ["external", foreign, end],
    ])
        costs(name, from, to);
    reportOutcomes(end);
    log("end", { issues: board.issues });
}
try {
    await run();
} finally {
    timers.forEach(clearInterval);
    for (const g of gates) g.resolve();
    peer.close();
    other.close();
    observer.close();
    processB.kill();
    model.closeAllConnections();
    model.close();
}

async function simulateGap(id) {
    muted = true;
    const missed = await begin(peer, id, "gap");
    await done(peer, missed.id);
    await sleep(480);
    muted = false;
    setTurn(stage("reconnect", id, "review"), missed);
    await Promise.all([audit(true), board.service.refresh()]);
    await sleep(1750);
}
