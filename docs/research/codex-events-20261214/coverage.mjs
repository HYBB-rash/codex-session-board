import { readdirSync, readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { begin, client, disk, home, launch, log, peek, sleep, tag, wait } from "./client.mjs";
import { model, scriptModelResponse } from "./native-composer-cdp.mjs";
import { makeBoard } from "./service.mjs";

log("clock", { utc: new Date().toISOString() });
const L = await client("local", "stdio"),
    S = await client("ssh", "ssh");
const done = (c, id) =>
    wait(() => c.events.some((m) => m.method === "turn/completed" && m.params.turn.id === id));
const view = async (c, id) => {
    const r = await c.rpc("thread/list", {
        limit: 100,
        modelProviders: [],
        sourceKinds: ["cli", "vscode", "appServer"],
        sortKey: "updated_at",
        useStateDbOnly: true,
    });
    return { row: r.data.find((t) => t.id === id), receipt: r.readStates?.[id] };
};
async function sameSecond() {
    const { id } = await launch(S);
    const t = await begin(S, id, "seed");
    await done(S, t.id);
    await sleep(1100 - (Date.now() % 1000));
    const pass = async (text) => {
        const turn = await begin(S, id, text);
        await done(S, turn.id);
        await sleep(100);
        const { row, receipt } = await view(L, id);
        await peek(L, id, text);
        log("stamp", {
            revision: tag(receipt?.revision, "v"),
            unread: tag(receipt?.firstUnread?.turnId, "r"),
            turn: tag(turn.id),
            updatedAt: row.updatedAt,
            recencyAt: row.recencyAt,
            status: row.status,
        });
        return { row, receipt };
    };
    const start = L.events.length;
    const first = await pass("one"),
        second = await pass("two");
    log("same-second", {
        same: isDeepStrictEqual(first.row, second.row),
        changedKeys: Object.keys(first.row).filter(
            (k) => !isDeepStrictEqual(first.row[k], second.row[k]),
        ),
        sameRevision: first.receipt?.revision === second.receipt?.revision,
        localEvents: L.events.slice(start).map((e) => e.method),
    });
}
async function snapshotReceipt(id, phase) {
    const { receipt } = await view(L, id);
    const latest = (await L.rpc("thread/turns/list", { threadId: id, limit: 1 })).data[0];
    log("receipt", {
        phase,
        thread: tag(id),
        revision: tag(receipt?.revision, "v"),
        unread: tag(receipt?.firstUnread?.turnId, "r"),
        turn: tag(latest.id, "r"),
        status: latest.status,
    });
    return receipt;
}

async function receipts() {
    const { id } = await launch(S);
    const t = await begin(S, id, "ordinary");
    await done(S, t.id);
    await sleep(100);
    const snapshot = (phase) => snapshotReceipt(id, phase);
    const receipt = await snapshot("before-mark");
    await S.rpc("thread/readState/update", {
        threadId: id,
        expectedRevision: receipt.revision,
        operation: { type: "read" },
    });
    await snapshot("read-mark-only");
    const g = Promise.withResolvers();
    let seen = false;
    scriptModelResponse("hold-stop", [
        async () => {
            seen = true;
            await g.promise;
            return {
                type: "message",
                role: "assistant",
                content: [{ type: "output_text", text: "discard" }],
            };
        },
    ]);
    const newer = await begin(S, id, "hold-stop");
    await wait(() => seen);
    await sleep(240);
    await snapshot("running");
    await S.rpc("turn/interrupt", { threadId: id, turnId: newer.id });
    g.resolve();
    await done(S, newer.id);
    await sleep(160);
    await snapshot("stopped");
    await peek(L, id, "stopped");
    disk(id, "stopped");
}
function ledger(id) {
    const records = readdirSync(home, { recursive: true })
        .filter(
            (f) => f.includes("enhancer-tasks-v1-") && f.includes(`${id}.`) && f.endsWith(".json"),
        )
        .sort();
    return records.map((f) => {
        const v = JSON.parse(readFileSync(`${home}/${f}`)).record;
        return [v.version, v.execution?.state, v.execution?.terminal];
    });
}

async function routes(c) {
    const x = await launch(c);
    const id = x.id;
    const gate = Promise.withResolvers();
    let seen = false;
    const prompt = `side-${c.name}`;
    scriptModelResponse(prompt, [
        async () => {
            seen = true;
            await gate.promise;
            return {
                type: "message",
                role: "assistant",
                id: prompt,
                content: [{ type: "output_text", text: "ok" }],
            };
        },
    ]);
    const turn = await begin(c, id, prompt);
    await wait(() => seen);
    await sleep(260);
    const b = makeBoard({ local: L, "remote-ssh:fixture": S }, { account: `route-${c.name}` });
    const inspect = async (phase) => {
        await b.sample("both", phase, id);
        const s = b.service.snapshot();
        log("pair", {
            executor: c.name,
            phase,
            id: tag(id),
            records: ledger(id),
            live: s.sessions
                .filter((t) => t.threadId === id)
                .map((t) => [t.hostId, t.state, t.canArchive]),
            recovering: s.recoveringSessions.filter((t) => t.threadId === id).map((t) => t.reason),
        });
    };
    for (const peer of [L, S]) await peek(peer, id, "same-host");
    await inspect("held");
    await inspect("still-live");
    gate.resolve();
    await done(c, turn.id);
    await sleep(200);
    disk(id, "released");
    await inspect("after-release");
}
try {
    await sameSecond();
    await receipts();
    await routes(L);
    await routes(S);
    log("end");
} finally {
    L.close();
    S.close();
    model.closeAllConnections();
    model.close();
}
