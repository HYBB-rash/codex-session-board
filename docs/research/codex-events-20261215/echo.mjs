import assert from "node:assert/strict";
import { basename } from "node:path";
import { begin, client, launch, log, ms, plan, sleep, tag, toolRequest, wait } from "./client.mjs";
import { observeBoardChanges } from "./dist/runtime/board/observation.js";
import { recordRead, verifiedEcho } from "./ledger-echo.mjs";
import { model, scriptModelResponse } from "./native-composer-cdp.mjs";
import { counts, makeBoard } from "./service.mjs";

const host = "local",
    controllers = [],
    pairs = [];
let phase = "seed",
    observe = false,
    threadId;
const marker = (name) => {
    phase = name;
    log("step", { phase });
};
const owner = await client("owner", "stdio", {}, (_, e, m) => {
    if (!observe || !m || m.id != null) return;
    const packet = { type: "mcp-notification", hostId: host, method: m.method, params: m.params };
    if (m.method === "fs/changed") {
        for (const { deliver } of pairs) void deliver(packet);
    } else if (phase !== "other-window" && m.method !== "item/completed") {
        for (const { observation } of pairs) observation.changed(packet);
        log("input", { phase, ...e });
    }
});
function project(b) {
    const s = b.service.snapshot();
    const card = s.sessions.find((t) => t.threadId === threadId);
    return {
        state: card?.state ?? (s.recoveringSessions.length ? "recovery" : "missing"),
        version: card?.version,
        turn: tag(card?.archiveTurnId, "r"),
    };
}
function recordReads(known) {
    return {
        async rpc(method, params) {
            const result = await owner.rpc(method, params);
            recordRead(known, method, params, result);
            return result;
        },
    };
}
function forward(b, name, host, watchId, paths) {
    const files = paths.map((p) => basename(p)).filter((f) => !f.startsWith("."));
    const here = project(b);
    const same =
        here.version != null &&
        files.length > 0 &&
        files.every((f) => f === `${threadId}.${here.version}.json`);
    const valid = b.calls.some((c) => c.watch === watchId);
    if (!valid) return false;
    const wake = name !== "blind" && b.service.taskChanged(host, watchId, paths);
    log("file", {
        phase,
        name,
        count: files.length,
        labels: files.map((f) =>
            f.startsWith(threadId)
                ? f.slice(threadId.length)
                : f === "identity"
                  ? "identity"
                  : "other",
        ),
        same,
        wake,
        here,
    });
    return wake;
}
function make(name) {
    const known = new Map(),
        probes = [];
    const b = makeBoard({ local: recordReads(known) }, { account: name });
    const abort = new AbortController();
    controllers.push(abort);
    const observation = observeBoardChanges(
        {
            ...b.service,
            taskChanged(host, watchId, paths) {
                return forward(b, name, host, watchId, paths);
            },
        },
        abort.signal,
        (e) => {
            throw e;
        },
    );
    async function deliver(packet) {
        if (
            name === "verify" &&
            (await verifiedEcho(
                { b, known, probes, owner, threadId, project, phase },
                packet,
            ).catch(() => false))
        )
            return;
        observation.changed(packet);
    }
    pairs.push({ name, b, observation, deliver, probes });
}
const complete = (t) =>
    wait(() =>
        owner.events.some((e) => e.method === "turn/completed" && e.params.turn.id === t.id),
    );
async function sample() {
    await sleep(920);
    for (const { name, b, probes } of pairs) {
        const calls = [...b.calls, ...probes].filter((c) => c.ms >= since);
        log("observed", {
            name,
            phase,
            ...project(b),
            life: calls.filter((c) =>
                ["thread/read", "thread/turns/list", "thread/timeline/list"].includes(c.method),
            ).length,
            methods: counts(calls),
            n: calls.length,
            issues: b.issues,
        });
    }
    since = ms();
}
let since;
const first = Promise.withResolvers(),
    last = Promise.withResolvers();
let seen = false,
    resumed = false;
try {
    log("clock", { utc: new Date().toISOString() });
    threadId = (await launch(owner)).id;
    await complete(await begin(owner, threadId, "seed"));
    await sleep(250);
    for (const name of ["all", "blind", "verify"]) make(name);
    for (const { name, b } of pairs) {
        await b.service.refresh();
        assert.equal(project(b).state, "review");
        log("seed", { name, ...project(b) });
    }
    await sleep(650);
    since = ms();
    observe = true;
    const prompt = "input-gate";
    scriptModelResponse(prompt, [
        async () => {
            seen = true;
            await first.promise;
            return toolRequest(true, "echo");
        },
        async () => {
            resumed = true;
            await last.promise;
            return {
                type: "message",
                id: "out",
                role: "assistant",
                content: [{ type: "output_text", text: "ok" }],
            };
        },
    ]);
    marker("send");
    const turn = await begin(owner, threadId, prompt, plan);
    await wait(() => seen);
    await sample();
    marker("question");
    first.resolve();
    const request = await wait(() =>
        owner.events.find((e) => e.method === "item/tool/requestUserInput"),
    );
    await sample();
    marker("reply");
    owner.answer(request.id, { answers: { test: { answers: ["Yes"] } } });
    await wait(() => resumed);
    await sample();
    marker("finish");
    last.resolve();
    await complete(turn);
    await sample();
    marker("other-window");
    const changed = await begin(owner, threadId, "other");
    await complete(changed);
    await sleep(220);
    for (const { name } of pairs) {
        const writer = makeBoard({ local: owner }, { account: name });
        await writer.service.refresh();
        log("written", { name, ...project(writer) });
    }
    await sample();
    log("end");
} finally {
    for (const a of controllers) a.abort();
    owner.close();
    model.closeAllConnections();
    model.close();
}
