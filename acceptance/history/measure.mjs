import assert from "node:assert/strict";
import { boardLab, createIndexGate, historicalThread, page, remote, totals } from "./board.mjs";

function samples(kind, count, mixedHosts) {
    const threads = Array.from({ length: count }, (_, i) => historicalThread(i + 1));
    return new Map(
        threads.map((thread, i) => {
            const slot = i % 27;
            const healthy = kind === "healthy";
            const review = !healthy && slot === 26;
            const interrupted = !healthy && slot >= 1 && slot <= 4;
            const turn = {
                id: "original",
                itemsView: "summary",
                status: interrupted ? "interrupted" : review ? "failed" : "completed",
                items: review ? [] : [{ type: "userMessage", id: "input" }],
            };
            return [
                thread.id,
                {
                    thread,
                    turn,
                    visible: healthy || review || kind === "indexed",
                    missing: interrupted && slot === 4,
                    host: mixedHosts && i % 2 ? remote : "local",
                },
            ];
        }),
    );
}

function sample(kind, count, mixedHosts) {
    const data = samples(kind, count, mixedHosts);
    return boardLab({
        indexGate: createIndexGate(),
        hosts: mixedHosts ? ["local", remote] : ["local"],
        rpc(method, { archived, threadId, includedThreadIds, limit, cursor }, host) {
            const row = data.get(threadId);
            switch (method) {
                case "thread/list": {
                    const all = archived
                        ? []
                        : [...data.values()].filter(
                              (r) =>
                                  r.host === host &&
                                  (!includedThreadIds || includedThreadIds.includes(r.thread.id)),
                          );
                    const start = Number(cursor ?? 0);
                    return {
                        data: all.slice(start, start + limit).map((r) => r.thread),
                        nextCursor: all.length > start + limit ? String(start + limit) : null,
                    };
                }
                case "thread/loaded/list":
                    return page([]);
                case "thread/read":
                    return { thread: row.thread };
                case "thread/turns/list":
                    return page(row.visible ? [row.turn] : []);
                case "thread/timeline/list":
                    return page([
                        {
                            type: row.missing ? "turnStarted" : "turnCompleted",
                            position: 5,
                            turnId: row.turn.id,
                            status: row.turn.status,
                        },
                    ]);
                case "thread/realtime/list":
                    assert.equal(limit, 1);
                    row.visible = kind !== "unprojected";
                    return {
                        ...page([]),
                        coverage: "ready",
                        snapshotEnd: 1,
                        projectedThroughItemIndex: 1,
                    };
                default:
                    assert.fail(method);
            }
        },
    });
}

function verify({ kind, count, stages, cost, stable, sessions, journal }) {
    const cycles = Math.floor(count / 27);
    const expected = kind === "healthy" ? 0 : kind === "unprojected" ? count : cycles * 2;
    assert.equal(sessions.filter((card) => card.state === null).length, expected);
    const blocked = ["raw", "indexed"].includes(kind) ? cycles * 3 : 0;
    assert.equal(sessions.filter((card) => card.state === "blocked").length, blocked);
    assert.equal(
        sessions.filter((card) => card.state === "review").length,
        count - expected - blocked,
    );
    assert.ok(stages.every(([, , n]) => n === 0));
    for (const card of sessions) {
        assert.ok(card.canOpen && card.canArchive);
        assert.equal(card.canDefer, card.state === "review");
        assert.equal(journal.record(card.threadId), undefined);
    }
    assert.equal(cost.repair, ["raw", "unprojected"].includes(kind) ? count - cycles : 0);
    assert.equal(stable.repair + stable.detail, 0);
    if (kind === "unprojected") assert.equal(stable.turns, 0);
}

const clock = Date.now;
async function measure(kind, count, mixedHosts = false) {
    const start = clock();
    let elapsed = 0;
    Date.now = () => start + elapsed * 1000;
    const { service, calls, journal } = sample(kind, count, mixedHosts);
    const stages = [];
    const stop = service.subscribe(({ sessions, recoveringSessions }) => {
        const view = [
            sessions.length,
            recoveringSessions.length,
            sessions.filter((c) => c.state === null).length,
        ];
        if (view.join() !== stages.at(-1)?.slice(1).join()) stages.push([elapsed, ...view]);
    });
    let stableAt, initial, initialWallMs;
    const times = [];
    try {
        const begin = performance.now();
        for (; elapsed <= Number(process.env.HISTORY_SECONDS ?? 80); elapsed += 4) {
            const before = calls.length;
            if (!elapsed) await service.refresh();
            else await service.reconcile(true);
            const view = service.snapshot();
            const seen = new Set(
                calls.filter((c) => c.method === "thread/turns/list").map((c) => c.id),
            );
            if (stableAt === undefined && seen.size === count && view.sessions.length === count) {
                stableAt = elapsed;
                initial = totals(calls);
                initialWallMs = Math.round(performance.now() - begin);
            }
            times.push([elapsed, totals(calls.slice(before))]);
        }
        const { sessions, recoveringSessions } = service.snapshot();
        assert.equal(sessions.length, count);
        assert.deepEqual(recoveringSessions, []);
        const cost = totals(calls);
        const stable = totals(calls.slice(initial.total));
        console.log(
            JSON.stringify({
                kind,
                count,
                mixedHosts,
                stableAt,
                initialWallMs,
                initial,
                stable,
                cost,
                stages,
                times,
            }),
        );
        if (process.argv.includes("--verify"))
            verify({ kind, count, stages, cost, stable, sessions, journal });
    } finally {
        stop();
        Date.now = clock;
    }
}
for (const n of [0, 5, 27, 63]) await measure("healthy", n);
for (const kind of ["raw", "indexed", "unprojected"]) await measure(kind, 27);
await measure("raw", 108, true);
await measure("healthy", 252, true);
