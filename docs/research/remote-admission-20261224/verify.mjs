import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const receipts = join(import.meta.dirname, "receipts");
function rows(path) {
    return readFileSync(path, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
}
function only(list, test, label) {
    const found = list.filter(test);
    assert.equal(found.length, 1, label);
    return found[0];
}
const kinds = { input: "waitingOnUserInput", approval: "waitingOnApproval" };
const versions = ["0.168.0", "0.179.0-alpha.5.1", "0.180.0"];
const runs = new Map();
let current;
for (const row of rows(process.argv[2] ?? join(receipts, "ssh.jsonl"))) {
    if (row.op === "environment") {
        if (current) assert.equal(current.at(-1).op, "end");
        const key = [row.cli, row.kind, row.scenario].join("/");
        assert.equal(row.enhancer, "1.5.96");
        assert(!runs.has(key));
        current = [];
        runs.set(key, current);
    }
    current.push(row);
}
assert.equal(runs.size, 12);
let missed = 0;
function checkRun(version, kind, scenario) {
    const flag = kinds[kind];
    const key = [`codex-cli ${version}`, kind, scenario].join("/");
    const run = runs.get(key);
    assert(run, key);
    const one = (op, phase, who, thread) =>
        only(
            run,
            (row) =>
                row.op === op &&
                (!phase || row.phase === phase) &&
                (!who || row.who === who) &&
                (!thread || row.thread === thread),
            [key, op, phase, who, thread].join(" "),
        );
    const board = (phase, ...states) => {
        const row = one("board", phase);
        assert.deepEqual(
            row.cards.map((c) => c.state),
            states,
            [key, phase].join(" "),
        );
        assert.deepEqual(row.errors, []);
        return row.cards;
    };
    const active = (row, expected) => {
        assert(row.loaded);
        assert.deepEqual(row.status, {
            type: "active",
            activeFlags: expected ? [expected] : [],
        });
        assert.equal(row.latest, "inProgress");
        assert.deepEqual(row.listed, row.status);
    };
    const gap = (row) => {
        assert(!row.loaded && !row.ended);
        assert.equal(row.status.type, "notLoaded");
        assert.deepEqual(row.listed, row.status);
        assert.equal(row.latest, "interrupted");
        assert(
            !row.timeline.some(([event, turn]) => event === "turnCompleted" && turn === row.turn),
        );
    };
    const other = kind === "input" ? kinds.approval : kinds.input;
    const pid = one("end").processes;
    assert.equal(run.at(-1).op, "end");
    assert(Number.isInteger(pid.ssh));
    assert.equal(pid.ssh, pid.shared);
    function checkObservers() {
        for (const who of ["ssh", "late"]) {
            const result = one("compare", undefined, who);
            const errors = ["thread/metadata/list", "thread/realtime/list"].map((method) => [
                method,
                -32600,
            ]);
            assert.deepEqual(result.errors, version === "0.168.0" ? errors : []);
            for (const [method, changed] of Object.entries(result.delta)) {
                if (method === "thread/read") assert.deepEqual(changed, ["updatedAt"]);
                else {
                    assert.equal(method, "thread/realtime/list");
                    assert(
                        changed.every((k) =>
                            ["snapshotEnd", "projectedThroughItemIndex"].includes(k),
                        ),
                    );
                }
            }
        }
    }
    function checkSharedReads() {
        for (const phase of ["mixed", "waiting", "late", "resumed"]) {
            const observer = phase === "late" ? "late" : "ssh";
            const [shared, independent] = board(
                phase,
                phase === "resumed" ? "in_progress" : "blocked",
                "unclassified",
            );
            active(one("read", phase, observer, shared.thread), phase === "resumed" ? null : flag);
            const owner = one("read", phase, "independent", independent.thread);
            active(owner, ["waiting", "late"].includes(phase) ? other : null);
            const remote = one("read", phase, observer, independent.thread);
            assert.equal(remote.turn, owner.turn);
            gap(remote);
            assert.equal(independent.canDefer, false);
            const events = one("events", undefined, observer, independent.thread);
            assert.deepEqual(events.statuses, []);
            assert.equal(events.requests, 0);
            assert.equal(one("events", undefined, observer, shared.thread).requests, 0);
        }
    }
    function checkTerminalEvents() {
        for (const phase of ["done", "failure", "interrupt"]) {
            for (const card of one("board", phase).cards) {
                const row = one("read", phase, "ssh", card.thread);
                assert.equal(
                    row.latest,
                    { done: "completed", failure: "failed", interrupt: "interrupted" }[phase],
                );
                assert(
                    row.ended &&
                        row.timeline.some(
                            ([event, turn, end]) =>
                                event === "turnCompleted" &&
                                turn === row.turn &&
                                end === row.latest,
                        ),
                );
            }
        }
    }
    if (scenario === "mixed") {
        for (const role of ["peer", "late", "returned"]) assert.equal(pid[role], pid.shared);
        assert.notEqual(pid.independent, pid.ssh);
        const [first] = board("single", "blocked");
        checkObservers();
        active(one("read", "before", "ssh"));
        active(one("read", "single", "ssh"), flag);
        const initial = one("board", "single").calls;
        assert(initial["fs/writeFile"] > 0 && initial["fs/watch"] > 0);
        board("parallel-active", "blocked", "in_progress");
        const pair = board("parallel-waiting", "blocked", "blocked");
        active(one("read", "parallel-waiting", "ssh", pair[0].thread), flag);
        active(one("read", "parallel-waiting", "ssh", pair[1].thread), other);
        assert(one("signal").calls["thread/read"] > 0);
        checkSharedReads();
        board("done", "review", "review");
        for (const c of board("failure", "blocked", "blocked")) assert(c.canDefer);
        for (const c of board("interrupt", "blocked", "blocked")) assert(!c.canDefer);
        assert.equal(one("deferral").thread, first.thread);
        assert.equal(one("deferral").state, "deferred");
        const turns = ["waiting", "reopened", "returned"].map(
            (phase) => one("read", phase, "ssh", first.thread).turn,
        );
        assert.equal(new Set(turns).size, 3);
        checkTerminalEvents();
        const ticks = run.filter((r) => r.op === "tick");
        assert.equal(ticks.length, 9);
        assert(ticks.at(-1).elapsed >= 35900 && ticks.some((t) => t.reads > 0));
        assert(
            ticks.every(
                (t) => t.thread === first.thread && t.seen === 0 && t.state === "unclassified",
            ),
        );
        assert.equal(one("resume").outcome, "active writer");
        active(one("read", "reopened", "independent", first.thread), other);
        gap(one("read", "reopened", "ssh", first.thread));
        gap(one("read", "after-resume", "ssh", first.thread));
        board("reopened", "unclassified");
        board("reopened-done", "review");
        active(one("read", "returned", "ssh", first.thread), flag);
        assert.equal(board("returned", "blocked")[0].thread, first.thread);
        board("returned-done", "review");
    } else checkDisconnect();
    function checkDisconnect() {
        assert.equal(pid.ssh, pid.reconnected);
        assert.equal(pid.restarted, pid.testOwner);
        assert.equal(new Set([pid.ssh, pid.restarted, pid.recovered]).size, 3);
        for (const phase of ["before-close", "owner-gone", "cold"])
            active(one("read", phase), flag);
        board("owner-gone", "blocked");
        const replay = one("replay");
        assert(replay.turnMatches && replay.observerRequests === 0);
        assert.equal(replay.method, one("request", undefined, "shared").method);
        active(one("read", "after-replay"));
        board("replayed-done", "review");
        active(one("read", "draining"), other);
        assert.equal(one("exited").code, 0);
        if (!one("exited").delivered) missed++;
        assert(one("restarted").samePath);
        assert.equal(one("read", "after-restart").latest, "completed");
        for (const suffix of ["restart", "loss"]) {
            const before = one("read", `before-${suffix}`);
            const after = one("read", `after-${suffix}`);
            assert.equal(after.thread, before.thread);
            assert.equal(after.turn, before.turn);
        }
        board("after-restart", "review");
        active(one("read", "before-loss"), flag);
        gap(one("read", "after-loss"));
        board("after-loss", "unclassified");
    }
}
for (const version of versions) {
    for (const kind of Object.keys(kinds)) {
        checkRun(version, kind, "mixed");
        checkRun(version, kind, "disconnect");
    }
}
const tui = rows(join(receipts, "tui-first.jsonl"));
const primed = rows(join(receipts, "service-first.jsonl"));
assert.equal(tui.length, 6);
assert.equal(primed.length, 12);
for (const version of [versions[0], versions[2]])
    for (const service of [undefined, "daemon", "socket"])
        for (const mode of ["default", "embedded", service ? "remote" : "disabled"]) {
            const r = only(
                service ? primed : tui,
                (x) => x.version === version && x.service === service && x.mode === mode,
            );
            const shared = ["default", "remote"].includes(mode);
            assert(r.prompt && r.offered && r.observerPidStable && r.requests === 0);
            if (!service)
                assert(!r.initialSocket && r.automatic === shared && r.spawned !== shared);
            for (const phase of ["input", "lateInput", "afterInput", "done"]) {
                const p = r[phase];
                assert.equal(p.loaded, shared);
                assert.deepEqual(
                    p.flags,
                    shared && ["input", "lateInput"].includes(phase) ? [kinds.input] : [],
                );
                assert.equal(
                    p.turn,
                    phase === "done" ? "completed" : shared ? "inProgress" : "interrupted",
                );
            }
        }
const desktop = JSON.parse(readFileSync(join(receipts, "desktop.json"), "utf8"));
assert.equal(desktop.enhanced.length, 3);
for (const mode of ["default", "valid", "invalid"]) {
    const r = only(desktop.enhanced, (x) => x.mode === mode);
    assert(!r.mounted && r.pendingAt22s);
    assert.equal(r.connectedPair, mode === "valid");
    assert.equal(r.main, r.connectedPair ? "websocket" : "stdio");
    assert.equal(r.workspaceSwitching, r.connectedPair ? "undefined" : "function");
    assert.equal(r.listSessions, r.workspaceSwitching);
}
assert.equal(desktop.bundledStart.length, 2);
assert(desktop.bundledStart.every((r) => r.outcome === "no complete local package"));
assert.equal(desktop.official.length, 4);
for (const r of desktop.official)
    assert(
        r.main === "stdio" &&
            r.childFlag &&
            r.hasPluginOverride &&
            r.status === "running" &&
            r.connectedUnixPeers === 0,
    );
console.log(
    "Verified 12 SSH cases, 18 TUI cases and 7 cold launches. Missing final events during graceful shutdown:",
    missed,
    "of 6. Device-wide coverage unproven.",
);
