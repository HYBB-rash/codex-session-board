import assert from "node:assert/strict";
import { boardLab, historicalThread, observeBoardChanges, page, totals } from "./board.mjs";

const clock = Date.now;
async function observe(count) {
    const start = clock();
    let t = 0;
    Date.now = () => start + t * 1000;
    const rows = Array.from({ length: count }, (_, i) => historicalThread(i + 1));
    const turns = new Map(
        rows.map((row) => [
            row.id,
            [
                {
                    id: "first",
                    itemsView: "summary",
                    status: "completed",
                    items: [{ type: "userMessage", id: "client" }],
                },
            ],
        ]),
    );
    const { service, calls, journal } = boardLab({
        rpc(method, { archived, threadId, limit }) {
            if (method === "thread/list") return page(archived ? [] : structuredClone(rows));
            if (method === "thread/loaded/list") return page([]);
            if (method === "thread/read")
                return { thread: structuredClone(rows.find((r) => r.id === threadId)) };
            if (method === "thread/turns/list")
                return page(structuredClone(turns.get(threadId).slice(0, limit)));
            return assert.fail(method);
        },
    });
    async function tick() {
        t += 4;
        await service.reconcile(true);
    }
    await service.refresh();
    const ready = () =>
        service
            .snapshot()
            .sessions.filter((c) => c.archiveTurnId === "first" && c.state === "review").length;
    while (ready() < count && t <= 64) await tick();
    assert.equal(ready(), count);
    const silent = t;
    for (const list of turns.values()) list.unshift({ ...list[0], id: "second" });
    const arrivals = new Map();
    for (let i = 0; arrivals.size < count && i < 40; i++) {
        await tick();
        for (const c of service.snapshot().sessions)
            if (c.archiveTurnId === "second" && !arrivals.has(c.id)) arrivals.set(c.id, t - silent);
    }
    assert.equal(arrivals.size, count);
    const row = rows.at(-1),
        list = turns.get(row.id);
    const max = Math.max(...arrivals.values());
    const min = Math.min(...arrivals.values());
    const changed = t;
    row.status = { type: "active", activeFlags: [] };
    row.updatedAt++;
    list.unshift({ ...list[0], status: "inProgress", id: "third" });
    const card = () => service.snapshot().sessions.find((c) => c.id === row.id);
    for (let i = 0; i < 16 && card()?.state !== "in_progress"; i++) await tick();
    const catalog = t - changed;
    assert.equal(card()?.state, "in_progress");
    row.status.activeFlags = ["waitingOnUserInput"];
    await tick();
    assert.equal(card()?.state, "blocked");
    const eventMs = await activeEvents(service, row, list);
    for (const thread of rows) assert.equal(journal.record(thread.id), undefined);
    console.log(
        JSON.stringify({
            count,
            silent: { min, max },
            catalog,
            activeWait: 4,
            eventMs,
            requests: totals(calls),
        }),
    );
    Date.now = clock;
}

async function activeEvents(service, row, list) {
    const lifetime = new AbortController();
    const events = observeBoardChanges(service, lifetime.signal, (error) => assert.fail(error));
    const phases = [
        ["turn/started", [], "in_progress"],
        ["thread/status/changed", ["waitingOnApproval"], "blocked"],
        ["turn/completed", null, "review"],
    ];
    const ms = [];
    try {
        for (const [method, flags, state] of phases) {
            row.status = flags ? { type: "active", activeFlags: flags } : { type: "idle" };
            if (!flags) list[0].status = "completed";
            const wait = Promise.withResolvers();
            const stop = service.subscribe((view) => {
                if (view.sessions.find((c) => c.id === row.id)?.state === state) wait.resolve();
            });
            const timer = setTimeout(() => wait.reject(new Error(method)), 3000);
            const begin = performance.now();
            events.changed({ hostId: "local", method, params: { threadId: row.id } });
            await wait.promise;
            ms.push(Math.round((performance.now() - begin) * 100) / 100);
            clearTimeout(timer);
            stop();
        }
        return ms;
    } finally {
        lifetime.abort();
    }
}
for (const count of [1, 27, 63]) await observe(count);
