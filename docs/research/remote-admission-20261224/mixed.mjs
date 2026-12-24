import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { begin, launch, log, sleep, tag, wait } from "./client.mjs";
import { observeBoardChanges } from "./dist/runtime/board/observation.js";
import {
    close,
    finish,
    host,
    live,
    observe,
    open,
    procs,
    relay,
    scenario,
    snapshot,
    stateOf,
} from "./lab.mjs";
import { failModelResponse, scriptModelResponse } from "./native-composer-cdp.mjs";
import { counts, makeBoard } from "./service.mjs";

async function details(c, x) {
    const p = { threadId: x.id };
    const target = { ...p, turnId: x.raw };
    const payloads = {};
    const specs = {
        "thread/read": p,
        "thread/turns/list": { ...p, limit: 1, sortDirection: "desc", itemsView: "full" },
        "thread/timeline/list": { ...p, limit: 64 },
        "thread/items/list": target,
        "thread/metadata/list": target,
        "thread/realtime/list": p,
    };
    for (const [method, args] of Object.entries(specs)) {
        payloads[method] = await c.rpc(method, args).catch((e) => ({ code: e.code ?? "error" }));
    }
    return payloads;
}
async function compare(c, x, baseline) {
    const now = await details(c, x);
    const diff = Object.keys(now).filter(
        (method) => !isDeepStrictEqual(now[method], baseline[method]),
    );
    const errors = Object.entries(now)
        .filter(([, v]) => v.code)
        .map(([method, v]) => [method, v.code]);
    const delta = Object.fromEntries(
        diff.map((k) => {
            const left = k === "thread/read" ? baseline[k].thread : baseline[k];
            const right = k === "thread/read" ? now[k].thread : now[k];
            return [
                k,
                [...new Set([...Object.keys(left), ...Object.keys(right)])].filter(
                    (p) => !isDeepStrictEqual(left[p], right[p]),
                ),
            ];
        }),
    );

    log("compare", { who: c.name, thread: tag(x.id), delta, errors });
}
await scenario(async (shared, ssh, board, proxy) => {
    const sharedKind = process.env.KIND;
    const outsideKind = sharedKind === "approval" ? "input" : "approval";
    const first = await live(shared, sharedKind);
    await sleep(250);
    await observe(ssh, first, "before");
    await first.ask();
    await sleep(120);
    await observe(ssh, first, "single");
    await snapshot(board, ssh.name, "single", [first]);
    async function sample(phase, rows, reader = ssh, view = board) {
        await sleep(250);
        for (const x of rows) {
            await observe(x.owner, x, phase);
            await observe(reader, x, phase);
        }
        await snapshot(view, reader.name, phase, rows, reader === ssh);
    }

    const peer = await open("peer", await relay(false));
    assert.equal(procs.get(peer.name), procs.get(ssh.name));
    const parallel = await live(peer, outsideKind);
    await sample("parallel-active", [first, parallel]);
    const stopObserving = new AbortController();
    const observer = observeBoardChanges(board.service, stopObserving.signal, (e) => {
        throw e;
    });
    const offset = ssh.events.length;
    await parallel.ask();
    const request = await wait(() =>
        ssh.events
            .slice(offset)
            .find(
                (m) =>
                    m.method === "thread/status/changed" &&
                    m.params.threadId === parallel.id &&
                    m.params.status.activeFlags?.length,
            ),
    );
    board.calls.length = 0;
    observer.changed({ hostId: host, method: request.method, params: request.params });
    await wait(() =>
        board.service
            .snapshot()
            .sessions.some((c) => c.threadId === parallel.id && c.state === "blocked"),
    );
    stopObserving.abort();
    log("signal", { thread: tag(parallel.id), calls: counts(board.calls) });
    await sample("parallel-waiting", [first, parallel]);
    await parallel.answer();
    await parallel.done();
    close(peer);
    const independent = await open("independent", "ssh-cli");
    assert.notEqual(procs.get(shared.name), procs.get(independent.name));
    const second = await live(independent, outsideKind);
    const both = [first, second];
    await sample("mixed", both);
    const baseline = await details(ssh, second);
    await second.ask();
    await sample("waiting", both);
    await compare(ssh, second, baseline);
    const late = await open("late", proxy);
    assert.equal(procs.get(ssh.name), procs.get(late.name));
    await sample("late", both, late, makeBoard({ [host]: late }));
    await compare(late, second, baseline);
    await Promise.all(both.map((x) => x.answer()));
    await sample("resumed", both);
    await Promise.all(both.map((x) => x.done()));
    await sample("done", both);
    for (const reader of [ssh, late])
        for (const { id } of both) {
            const all = reader.events.filter(
                (m) => (m.params?.threadId ?? m.params?.thread?.id) === id,
            );
            log("events", {
                who: reader.name,
                thread: tag(id),
                requests: all.filter((m) => m.id != null).length,
                statuses: all
                    .filter((m) => m.method === "thread/status/changed")
                    .map((m) => m.params.status),
            });
        }
    for (const kind of ["failure", "interrupt"]) {
        const rows = await Promise.all(
            [shared, independent].map(async (owner) => {
                const { id } = await launch(owner, { historyMode: "paginated" });
                const prompt = `terminal-${owner.name}-${kind}`;
                const gate = Promise.withResolvers();
                let started = false;
                if (kind === "failure") failModelResponse(prompt);
                else
                    scriptModelResponse(prompt, [
                        async () => {
                            started = true;
                            await gate.promise;
                            return {
                                id: "cancelled",
                                type: "message",
                                role: "assistant",
                                content: [{ type: "output_text", text: "end" }],
                            };
                        },
                    ]);
                const t = await begin(owner, id, prompt);
                if (kind === "interrupt") {
                    await wait(() => started);
                    await owner.rpc("turn/interrupt", { threadId: id, turnId: t.id });
                    gate.resolve();
                }
                const result = await finish(owner, t);
                assert.equal(result.status, kind === "failure" ? "failed" : "interrupted");
                return { owner, id, turn: tag(t.id, "r") };
            }),
        );
        await sample(kind, rows);
    }
    const { id, version, inputVersion, sectionVersion } = board.service
        .snapshot()
        .sessions.find((c) => c.threadId === first.id);
    const change = await board.service.update({
        id,
        version,
        inputVersion,
        sectionVersion,
        intent: "defer",
    });
    assert.equal(change.session.state, "deferred");
    log("deferral", { thread: tag(first.id), state: change.session.state });
    close(shared);
    await wait(async () => !(await ssh.rpc("thread/loaded/list")).data.includes(first.id), 15000);
    const from = ssh.events.length;
    const next = await live(independent, outsideKind, first.id);
    assert.equal(next.id, first.id);
    assert.notEqual(next.raw, first.raw);
    await next.ask();

    const since = Date.now();
    for (let tick = 1; tick <= 9; tick++) {
        await sleep(Math.max(0, since + tick * 4000 - Date.now()));
        board.calls.length = 0;
        await board.service.reconcile(true);
        const { state } = stateOf(board.service.snapshot(), next.id);
        log("tick", {
            tick,
            elapsed: Date.now() - since,
            thread: tag(next.id),
            state,
            seen: ssh.events
                .slice(from)
                .filter(
                    (m) => m.params?.threadId === next.id && m.method === "thread/status/changed",
                ).length,
            reads: board.calls.filter(
                (c) => c.thread === tag(next.id) && c.method === "thread/turns/list",
            ).length,
        });
    }
    await sample("reopened", [next]);
    await ssh.rpc("thread/resume", { threadId: next.id, excludeTurns: true }).then(
        () => log("resume", { outcome: "joined" }),
        (e) =>
            log("resume", {
                outcome: e.message.includes("active writer") ? "active writer" : "other",
                code: e.code,
            }),
    );
    await observe(ssh, next, "after-resume");
    await next.answer();
    await next.done();
    await sample("reopened-done", [next]);
    const returned = await open("returned", await relay(false));
    close(independent);
    await wait(() => independent.peer.exitCode !== null);
    const back = await live(returned, sharedKind, first.id);
    await back.ask();
    await sample("returned", [back]);
    await back.answer();
    await back.done();
    await sample("returned-done", [back]);
});
