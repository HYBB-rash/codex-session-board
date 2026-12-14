import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { createIndexGate } from "../../dist/extensions/history-index.js";
import { boardLab, remote, totals } from "./board.mjs";

const [host, binary, selection] = process.argv.slice(2);
const keys = readFileSync(selection, "utf8").trim().split(/\s+/);
const source = readFileSync(new URL("./isolated.py", import.meta.url)).toString("base64");
const python = `python3 -u -c 'import base64;exec(base64.b64decode("${source}"))'`;
const child = spawn(
    "ssh",
    ["-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "--", host, python],
    { stdio: ["pipe", "pipe", "inherit"] },
);
const pending = new Map();
let next = 0;
const start = Promise.withResolvers();
createInterface({ input: child.stdout }).on("line", (line) => {
    const data = JSON.parse(line);
    if (!data.id) return start.resolve(data);
    const op = pending.get(data.id);
    pending.delete(data.id);
    if (data.error)
        op.reject(Object.assign(new Error(data.message ?? "native error"), { code: data.error }));
    else op.resolve(data.result);
});
child.once("exit", (code) => {
    const error = new Error(`Isolated server exited (${code})`);
    start.reject(error);
    for (const op of pending.values()) op.reject(error);
    if (code) process.exitCode = 1;
});
const send = (value) => child.stdin.write(`${JSON.stringify(value)}\n`);
function rpc(method, params = {}) {
    const id = ++next,
        op = Promise.withResolvers();
    pending.set(id, op);
    send({ method, params, id });
    return op.promise;
}
function lab(journal) {
    return boardLab({
        rpc,
        hosts: [remote],
        indexGate: createIndexGate(),
        journal,
        archive: ({ threadId, action }) => {
            assert.equal(action, "archive");
            return rpc("thread/archive", { threadId });
        },
    });
}
async function scan({ service, calls }) {
    const started = performance.now();
    await service.refresh();
    for (let i = 0; i < keys.length; i++) {
        if (
            new Set(calls.filter((c) => c.method === "thread/turns/list").map((c) => c.id)).size ===
                keys.length &&
            !service.snapshot().scanningSessions?.length
        )
            break;
        await service.reconcile(true);
    }
    const { sessions, recoveringSessions } = service.snapshot();
    const cards = [...sessions, ...recoveringSessions.map((row) => row.archiveTarget)];
    console.log(
        JSON.stringify({
            scanMs: Math.round(performance.now() - started),
            requests: totals(calls),
            states: sessions.reduce((acc, c) => {
                acc[c.state] = (acc[c.state] ?? 0) + 1;
                return acc;
            }, {}),
            defer: sessions.filter((c) => c.canDefer).length,
            archive: cards.filter((c) => c?.canArchive).length,
            gaps: recoveringSessions.map((r) => [parseInt(r.threadId.slice(-12), 16), r.reason]),
        }),
    );
    return cards;
}
async function readback() {
    const report = await rpc("report");
    console.log(JSON.stringify(report));
    assert.ok(Object.values(report.changed).every((count) => count === 0));
    assert.equal(report.loaded + report.turnStarts, 0);
    assert.equal(report.active, keys.length);
    assert.equal(report.matchedSinceProjection, true);
}

async function decisions({ service, journal }) {
    const previous = service.snapshot().sessions.filter((c) => c.canDefer);
    assert.ok(previous.length);
    for (const { id, version, inputVersion, sectionVersion } of previous) {
        const { session } = await service.update({
            id,
            version,
            inputVersion,
            sectionVersion,
            intent: "save-note",
            note: "isolated",
        });
        const saved = await service.update({
            id,
            version: session.version,
            inputVersion: session.inputVersion,
            sectionVersion: session.sectionVersion,
            intent: "defer",
        });
        assert.equal(saved.session.state, "deferred");
    }
    await rpc("restart");
    const next = lab(journal);
    await scan(next);
    const retained = next.service
        .snapshot()
        .sessions.filter((c) => c.state === "deferred" && c.note === "isolated");
    assert.deepEqual(retained.map((c) => c.id).sort(), previous.map((c) => c.id).sort());
    console.log(JSON.stringify({ retained: retained.length }));
    await readback();
}
const experimental = !process.argv.includes("--stable");
try {
    send({ binary, keys, experimental });
    console.log(JSON.stringify(await start.promise));
    const current = lab();
    await scan(current);
    await readback();
    await rpc("restart");
    const reopened = lab(current.journal);
    const cards = await scan(reopened);
    await readback();
    if (process.argv.includes("--decisions")) await decisions(reopened);
    else if (process.argv.includes("--archive-copies")) {
        const results = [];
        for (const {
            id,
            updatedAt,
            version,
            inputVersion,
            sectionVersion,
            archiveTurnId,
            archiveInputKey,
        } of cards) {
            const { item } = await reopened.service.archiveBesideBoard(
                {
                    id,
                    updatedAt,
                    version,
                    inputVersion,
                    sectionVersion,
                    turnId: archiveTurnId,
                    inputKey: archiveInputKey,
                    attemptId: crypto.randomUUID(),
                },
                "board",
            );
            results.push(item.status);
        }
        await rpc("restart");
        console.log(JSON.stringify({ results, report: await rpc("report") }));
        assert.ok(results.every((status) => status === "archived"));
        for (const { threadId } of cards) await rpc("thread/unarchive", { threadId });
        await rpc("restart");
        const restored = await rpc("report");
        console.log(JSON.stringify({ restored }));
        assert.equal(restored.active, keys.length);
        assert.equal(restored.changed.raw, 0);
    }
} finally {
    child.stdin.end();
}
