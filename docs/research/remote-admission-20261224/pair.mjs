import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { cwd, log, ms, sleep, tag, wait } from "./client.mjs";
import { observeBoardChanges } from "./dist/runtime/board/observation.js";
import { close, host, live, observe, open, procs, relay, scenario, stateOf } from "./lab.mjs";
import { counts, makeBoard } from "./service.mjs";

const control = "remote-control:fixture";
const cli = process.cwd() + "/standalone/bin/codex";
const address = process.env.XDG_RUNTIME_DIR + "/second.sock";

function cardState(view, row) {
    const snap = view.service.snapshot();
    const found = snap.sessions.filter((c) => c.threadId === row.id);
    assert.equal(found.length, 1);
    assert.equal(found[0].hostId, host);
    const { automaticState, codexStatus, version } = found[0];
    return { ...stateOf(snap, row.id), automaticState, codexStatus, version };
}

function record(view, phase, rows, expected, start) {
    const cards = rows.map((row) => cardState(view, row));
    const reads = view.calls.filter((call) => call.hostId !== host);
    const controlCalls = counts(reads);
    assert.deepEqual(view.issues, []);
    assert.equal(view.service.snapshot().sessions.length, 2);
    assert.equal(view.service.snapshot().recoveringSessions.length, 0);
    const invalid = reads.filter(
        (call) =>
            ![
                "thread/list",
                "thread/loaded/list",
                "project/list",
                "thread/read",
                "thread/turns/list",
                "fs/readFile",
            ].includes(call.method),
    );
    assert.deepEqual(invalid, []);
    if (phase === "no-observer" || phase === "revoked") {
        assert(!controlCalls["thread/read"] && !controlCalls["thread/turns/list"]);
    }
    const peakCards = Math.max(...view.changes.map((sample) => sample.n));
    if (phase !== "no-observer") assert.equal(peakCards, 2);
    log("sample", { phase, cards, peakCards, controlCalls, msSinceStart: ms() - start });
    assert.deepEqual(
        cards.map((card) => card.state),
        expected,
    );
    for (const card of cards) {
        assert.equal(card.canDefer, card.state === "review");
        if (card.state === "blocked") assert.equal(card.automaticState, "blocked");
    }
    view.calls.length = 0;
}

async function checkDuplicates(routes, rows) {
    const alias = "remote-control:parallel";
    const other = await open("additional-reader", await relay(true, address));
    assert.equal(procs.get(other.name), procs.get("second-reader"));
    const grants = new Map([
        [control, new AbortController()],
        [alias, new AbortController()],
    ]);
    const view = makeBoard(
        { ...routes, [alias]: other },
        {
            controlObservation: ({ control: link }) => grants.get(link.hostId).signal,
        },
    );
    const start = ms();
    await view.service.refresh();
    for (const link of grants.keys()) {
        const sample = view.calls.filter(
            (call) => call.hostId === link && call.method === "thread/read",
        );
        assert.equal(sample.length, 2);
    }
    record(view, "two-observers", rows, ["blocked", "blocked"], start);
    grants.get(control).abort();
    record(view, "one-remaining", rows, ["blocked", "blocked"], start);
    grants.get(alias).abort();
    record(view, "all-revoked", rows, ["blocked", "unclassified"], start);
}

async function runPair(shared, ssh, peer, reader) {
    const a = await live(shared, process.env.KIND === "input" ? "approval" : "input");
    const b = await live(peer, process.env.KIND);
    const rows = [a, b];
    await a.ask();
    await sleep(300);
    const routes = { [host]: ssh, [control]: reader };
    const baseline = makeBoard(routes);
    let grant = new AbortController();
    const options = {
        controlObservation: ({ owner, control: link }) => {
            assert.equal(owner.hostId, host);
            assert.equal(link.hostId, control);
            return grant.signal;
        },
    };
    const view = makeBoard(routes, options);
    const poll = makeBoard(routes, options);
    async function refresh(board, phase, expected) {
        const start = ms();
        await board.service.refresh();
        record(board, phase, rows, expected, start);
    }
    await refresh(view, "initial", ["blocked", "in_progress"]);
    await refresh(poll, "poll-initial", ["blocked", "in_progress"]);
    const stop = new AbortController();
    const notifier = observeBoardChanges(view.service, stop.signal, (e) => {
        throw e;
    });
    const offset = reader.events.length;
    await b.ask();
    const event = await wait(() =>
        reader.events
            .slice(offset)
            .find(
                (m) =>
                    m.method === "thread/status/changed" &&
                    m.params.threadId === b.id &&
                    m.params.status.activeFlags?.length,
            ),
    );
    const start = ms();
    notifier.changed({ hostId: control, method: event.method, params: event.params });
    await wait(() =>
        view.service
            .snapshot()
            .sessions.some(
                (c) => c.threadId === b.id && c.state === "blocked" && c.hostId === host,
            ),
    );
    log("published", { changes: view.changes });
    assert(view.changes.every((sample) => sample.n <= 2));
    stop.abort();
    log("delivered", {
        method: event.method,
        flag: event.params.status.activeFlags[0],
        thread: tag(b.id),
    });
    record(view, "notification", rows, ["blocked", "blocked"], start);
    for (const row of rows)
        for (const endpoint of [ssh, reader]) await observe(endpoint, row, "waiting");
    await refresh(baseline, "no-observer", ["blocked", "unclassified"]);
    await checkDuplicates(routes, rows);
    await sleep(Math.max(0, 4150 - (ms() - start)));
    await poll.service.reconcile(true);
    record(poll, "poll-only", rows, ["blocked", "blocked"], start);
    const revoked = ms();
    grant.abort();
    record(view, "revoked", rows, ["blocked", "unclassified"], revoked);
    grant = new AbortController();
    await refresh(view, "rechecked", ["blocked", "blocked"]);
    await b.answer();
    const withheld = ms();
    await sleep(4150);
    await view.service.reconcile(true);
    record(view, "withheld", rows, ["blocked", "in_progress"], withheld);
    await a.answer();
    await a.done();
    await b.done();
    await sleep(350);
    await refresh(view, "completed", ["review", "review"]);
    await verifyNextTurn(view, rows, shared, peer, ssh, reader);
}

async function verifyNextTurn(view, rows, shared, peer, ssh, reader) {
    const [first] = rows;
    const read = () => view.service.snapshot().sessions.find((c) => c.threadId === first.id);
    const defer = () => {
        const { id, version, inputVersion, sectionVersion } = read();
        return view.service.update({ id, version, inputVersion, sectionVersion, intent: "defer" });
    };
    const saved = await defer();
    assert.equal(saved.session.state, "deferred");
    log("deferral", {
        thread: tag(first.id),
        turn: first.turn,
        state: saved.session.state,
        version: saved.session.version,
    });
    close(shared);
    await wait(async () => !(await ssh.rpc("thread/loaded/list")).data.includes(first.id), 15000);
    const next = await live(peer, process.env.KIND, first.id);
    assert.equal(next.id, first.id);
    assert.notEqual(next.raw, first.raw);
    const offset = reader.events.length;
    await next.ask();
    const event = await wait(() =>
        reader.events
            .slice(offset)
            .find(
                (m) =>
                    m.method === "thread/status/changed" &&
                    m.params.threadId === first.id &&
                    m.params.status.activeFlags?.length,
            ),
    );
    const handler = new AbortController();
    const observer = observeBoardChanges(view.service, handler.signal, (e) => {
        throw e;
    });
    view.calls.length = 0;
    const start = ms();
    if (process.env.WITHHOLD_HANDOFF === "1") {
        const ticks = [];
        assert.equal(read().state, "deferred");
        const timer = setInterval(() => {
            ticks.push({ elapsed: ms() - start, state: read().state });
            observer.tick();
        }, 4000);
        try {
            await wait(() => read()?.state === "blocked", 24500);
        } finally {
            clearInterval(timer);
            handler.abort();
            log("handoff-ticks", {
                ticks,
                after: read()?.state,
                flag: event.params.status.activeFlags[0],
            });
        }
    } else {
        observer.changed({ hostId: control, method: event.method, params: event.params });
        await wait(() => read()?.state === "blocked");
        handler.abort();
    }
    record(view, "new-turn", rows, ["blocked", "review"], start);
    await observe(ssh, next, "new-turn");
    await observe(reader, next, "new-turn");
    const version = read().version;
    await assert.rejects(defer());
    assert.equal(read().version, version);
    log("rejected-deferral", {
        thread: tag(next.id),
        turn: next.turn,
        version,
        state: read().state,
    });
    await next.answer();
    await next.done();
    await sleep(350);
    const finish = ms();
    await view.service.refresh();
    record(view, "new-completed", rows, ["review", "review"], finish);
}

await scenario(async (shared, ssh) => {
    const second = spawn(cli, ["app-server", "--listen", "unix://" + address], {
        cwd,
        stdio: "ignore",
    });
    try {
        await wait(() => existsSync(address));
        const peer = await open("second-owner", await relay(false, address));
        const reader = await open("second-reader", await relay(true, address));
        assert.equal(procs.get(peer.name), second.pid);
        assert.equal(procs.get(reader.name), second.pid);
        assert.notEqual(procs.get(shared.name), second.pid);
        await runPair(shared, ssh, peer, reader);
    } finally {
        second.kill();
    }
});
