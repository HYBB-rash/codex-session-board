import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { begin, client, disk, home, launch, log, peek, sleep, tag, wait } from "./client.mjs";
import { observeBoardChanges } from "./dist/runtime/board/observation.js";
import { recordRead, verifiedEcho } from "./ledger-echo.mjs";
import { model, scriptModelResponse } from "./native-composer-cdp.mjs";
import { makeBoard } from "./service.mjs";

const mode = process.env.MODE;
const known = new Map(),
    probes = [];
log("clock", { utc: new Date().toISOString(), mode });
const A = await client("A", "stdio");
let wake, head;
function project(b) {
    const card = b.service.snapshot().sessions.find((t) => t.threadId === id);
    return { version: card?.version, turn: tag(card?.archiveTurnId, "r") };
}
async function deliver(packet) {
    if (mode !== "race" && packet.method === "fs/changed") {
        const skip = await verifiedEcho(
            { b, known, probes, owner: B, threadId: id, project, phase: mode },
            packet,
        ).catch(() => false);
        if (skip) {
            log("suppressed");
            return;
        }
    }
    wake.changed(packet);
}
const B = await client("B", "stdio", {}, (kind, evt, msg) => {
    log(kind, evt);
    if (msg && wake)
        void deliver({
            type: "mcp-notification",
            hostId: "local",
            method: msg.method,
            params: msg.params,
        });
});
const done = (t) =>
    wait(() => A.events.some((e) => e.method === "turn/completed" && e.params.turn.id === t.id));
const { id } = await launch(A, { historyMode: "paginated" });
let count = 0,
    injected;
async function interruptNewTurn() {
    const gate = Promise.withResolvers();
    let sent = false;
    const prompt = "stop-inside-read";
    scriptModelResponse(prompt, [
        async () => {
            sent = true;
            await gate.promise;
            return {
                type: "message",
                role: "assistant",
                id: "unused",
                content: [{ type: "output_text", text: "none" }],
            };
        },
    ]);
    const t = await begin(A, id, prompt);
    await wait(() => sent);
    log("provider-held", { turn: tag(t.id, "r") });
    await A.rpc("turn/interrupt", { threadId: id, turnId: t.id });
    gate.resolve();
    await done(t);
    await sleep(90);
    disk(id, "after-interrupt");
    await peek(A, id, "owner-stop");
    injected = t.id;
}
const b = makeBoard({
    local: {
        async rpc(method, p) {
            if (method === "thread/read" && ++count === 2) await interruptNewTurn();
            const result = await B.rpc(method, p);
            recordRead(known, method, p, result);
            if (method === "thread/turns/list") head = result.data[0];
            if (method === "thread/read")
                log("guard", {
                    count,
                    status: result.thread.status,
                    updatedAt: result.thread.updatedAt,
                    revision: tag(result.readState?.revision, "v"),
                });
            if (method === "thread/turns/list")
                log("page", { turn: tag(result.data[0]?.id, "r"), status: result.data[0]?.status });
            if (method === "thread/read" && count === 2 && mode === "race-head") {
                const current = (
                    await B.rpc("thread/turns/list", {
                        threadId: id,
                        limit: 1,
                        itemsView: "summary",
                        sortDirection: "desc",
                    })
                ).data[0];
                const match = head?.id === current?.id && head?.status === current?.status;
                log("validate-head", {
                    expected: tag(head?.id, "r"),
                    actual: tag(current?.id, "r"),
                    match,
                });
                if (!match) throw Error("lab: turn advanced during read");
            }
            return result;
        },
    },
});
const abort = new AbortController();
function record(stage, s = b.service.snapshot()) {
    const card = s.sessions.find((t) => t.threadId === id);
    const files = readdirSync(home, { recursive: true })
        .filter(
            (f) => f.includes("enhancer-tasks-v2-") && f.includes(`${id}.`) && f.endsWith(".json"),
        )
        .sort();
    const records = files.map((f) => {
        const r = JSON.parse(readFileSync(`${home}/${f}`)).session;
        return [r.version, tag(r.execution?.turnId, "r"), r.execution?.termination];
    });
    log("board", {
        stage,
        turn: tag(card?.archiveTurnId, "r"),
        state: card?.state,
        version: card?.version,
        records,
    });
}
try {
    await sleep(1050 - (Date.now() % 1000));
    const t = await begin(A, id, "first");
    await done(t);
    await sleep(90);
    await peek(B, id, "before");
    b.service.subscribe((s) => record("published", s));
    wake = observeBoardChanges(b.service, abort.signal, (e) => {
        throw e;
    });
    await b.service.refresh();
    assert.ok(injected);
    record("after-guard");
    await peek(B, id, "independent-check");
    await sleep(900);
    record("after-watch");
    await b.service.refresh();
    record("after-catalog");
    if (mode === "race-ledger") {
        await sleep(31000);
        await b.service.refresh();
        record("expired");
    }
    b.service.notice("local", id);
    await b.service.reconcile();
    record("forced-target");
    log("end", { errors: b.issues, supplementaryChecks: probes.length });
} finally {
    abort.abort();
    A.close();
    B.close();
    model.closeAllConnections();
    model.close();
}
