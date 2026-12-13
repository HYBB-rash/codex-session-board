import assert from "node:assert/strict";
import { client, cwd, log, sleep } from "./client.mjs";
import { counts, makeBoard } from "./service.mjs";

function histogram(values) {
    const result = {};
    for (const x of values) result[x] = (result[x] ?? 0) + 1;
    return result;
}
const wall = Date.now;
let offset = 0;
Date.now = () => wall() + offset;
const ssh = "remote-ssh:fixture",
    A = await client("A", "stdio", {}, () => {}),
    B = await client("S", "ssh", {}, () => {});
function fixture(size, age = 0) {
    const now = Math.floor(wall() / 1000) - (age === "mixed" ? 3600 : age);
    const rows = Array.from({ length: size }, (_, i) => ({
        id: crypto.randomUUID(),
        name: "test",
        cwd,
        source: "vscode",
        preview: "",
        projectId: null,
        updatedAt: age === "mixed" && i === 0 ? now + 3600 : now,
        createdAt: now - 1,
        section: null,
        sectionEnteredAt: null,
        ephemeral: false,
        status: { type: "idle" },
        turns: [],
    }));
    const index = new Map(rows.map((r) => [r.id, r]));
    return async (method, p) => {
        if (method === "thread/list") {
            return listing(p, rows);
        }
        if (method === "thread/loaded/list" || method === "project/list")
            return { data: [], nextCursor: null };
        if (method === "thread/read") return { thread: index.get(p.threadId) };
        if (method === "thread/turns/list")
            return {
                data: [
                    {
                        id: `turn-${p.threadId}`,
                        status: "completed",
                        startedAt: now - 1,
                        completedAt: now,
                        itemsView: "summary",
                        items: [{ id: `u-${p.threadId}`, type: "userMessage" }],
                    },
                ],
                nextCursor: null,
            };
    };
}
const lifecycle = (calls) =>
    calls.filter((c) => c.method === "thread/read" || c.method === "thread/turns/list");
async function stable(n, host, age = 0, budget = 20) {
    offset = 0;
    const f = fixture(n, age),
        peer = host === "local" ? A : B;
    const board = makeBoard(
        { [host]: { rpc: async (m, p) => (await f(m, p)) ?? peer.rpc(m, p) } },
        { account: crypto.randomUUID(), settings: { historyPerPoll: budget } },
    );
    for (let i = 0; i < Math.ceil(n / budget) + 2; i++) await board.service.refresh();
    const snapshot = board.service.snapshot();
    assert.equal(snapshot.sessions.length, n);
    const versions = snapshot.sessions.map((s) => s.version);
    board.changes.length = board.calls.length = 0;
    offset = 3600000;
    const cycles = [];
    for (let i = 0; i < 6; i++) {
        const start = board.calls.length;
        await board.service.refresh();
        const sample = board.service.snapshot();
        assert.deepEqual(
            sample.sessions.map((s) => s.version),
            versions,
        );
        const life = lifecycle(board.calls.slice(start));
        cycles.push({ reads: life.length, distinct: new Set(life.map((x) => x.thread)).size });
    }
    log("stable", {
        n,
        host,
        age,
        budget,
        cycles,
        reads: lifecycle(board.calls).length,
        methods: counts(board.calls),
        versions: histogram(versions),
        issues: board.issues,
        published: board.changes,
    });
}
function delayedBoards() {
    offset = 0;
    const local = fixture(2),
        remote = fixture(31);
    let arm = false;
    const archive = Promise.withResolvers(),
        turn = Promise.withResolvers(),
        first = Promise.withResolvers(),
        finish = Promise.withResolvers(),
        releaseLocal = Promise.withResolvers(),
        permit = Promise.withResolvers();
    const board = makeBoard(
        {
            local: {
                async rpc(m, p) {
                    if (arm && m === "thread/loaded/list") await releaseLocal.promise;
                    return (await local(m, p)) ?? A.rpc(m, p);
                },
            },
            [ssh]: {
                async rpc(m, p) {
                    if (arm && m === "thread/list" && p.archived) {
                        archive.resolve();
                        await permit.promise;
                    }
                    if (arm && m === "thread/read") {
                        first.resolve();
                        await finish.promise;
                    }
                    if (arm && m === "thread/loaded/list") await turn.promise;
                    return (await remote(m, p)) ?? B.rpc(m, p);
                },
            },
        },
        { account: "flicker" },
    );
    return {
        board,
        archive,
        turn,
        first,
        finish,
        releaseLocal,
        permit,
        arm: () => {
            arm = true;
        },
    };
}
async function flicker() {
    const { board, archive, turn, first, finish, releaseLocal, permit, arm } = delayedBoards();
    for (let i = 0; i < 3; i++) await board.service.refresh();
    board.calls.length = 0;
    board.changes.length = 0;
    const sample = async (phase) => {
        const s = await board.service.desktopSnapshot();
        log("visible", {
            phase,
            normal: s.sessions.length,
            recovery: s.recoveringSessions.length,
            reasons: histogram(s.recoveringSessions.map((x) => x.reason)),
            published: board.changes.splice(0),
        });
    };
    await sample("before");
    arm();
    const refresh = board.service.refresh();
    await archive.promise;
    releaseLocal.resolve();
    await sleep(80);
    await sample("ssh-archive-pending");
    permit.resolve();
    await first.promise;
    turn.resolve();
    await sleep(80);
    await sample("ssh-inspect-pending");
    finish.resolve();
    await refresh;
    await sample("after");
    log("barriers", { issues: board.issues, methods: counts(board.calls) });
}
try {
    await stable(1, "local");
    await stable(31, ssh);
    await stable(31, ssh, 3600);
    await stable(31, ssh, "mixed");
    await stable(100, ssh);
    await stable(300, "local");
    await flicker();
    log("end");
} finally {
    A.close();
    B.close();
}

function listing(p, rows) {
    if (p.archived) return { data: [], nextCursor: null };
    const start = Number(p.cursor) || 0;
    return {
        data: rows.slice(start, start + p.limit),
        nextCursor: start + p.limit >= rows.length ? null : String(start + p.limit),
    };
}
