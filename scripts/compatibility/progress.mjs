import assert from "node:assert/strict";
import { constants, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { regular, sha256 } from "./workspace.mjs";

function lifetime(pid) {
    const fields = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1).split(" ");
    const start = fields[19];
    assert.match(start, /^\d+$/);
    return sha256(readFileSync("/proc/sys/kernel/random/boot_id", "utf8") + start);
}

function running({ pid, birth }) {
    assert(Number.isSafeInteger(pid) && pid > 0);
    try {
        return lifetime(pid) === birth;
    } catch (error) {
        return error.code === "ENOENT" ? false : null;
    }
}

const file = (dir) => join(dir, "progress.jsonl");
const opened = ({ execution, startedAt }) => ({ event: "open", execution, startedAt });
const started = ({ name, startedAt }) => ({ event: "start", name, startedAt });
const ended = ({ name, status, durationMs, exitCode, signal, error }) => ({
    event: "end",
    name,
    status,
    durationMs,
    exitCode,
    signal,
    error,
});
const line = (entry) => `${JSON.stringify(entry)}\n`;

export function beginProgress(dir, record) {
    const { pid, ppid } = process;
    record.execution = { pid, ppid, birth: lifetime(pid) };
    const path = file(dir);
    writeFileSync(path, line(opened(record)), { flag: "wx", mode: 0o600, flush: true });
    const append = (event) =>
        writeFileSync(path, line(event), {
            flag: constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW,
            flush: true,
        });
    return { start: (step) => append(started(step)), end: (step) => append(ended(step)) };
}

export function describeError(error) {
    const { name, code, status, signal } = error ?? {};
    return {
        name,
        code,
        status,
        signal,
        message: String(error?.message ?? error)
            .split("\n")[0]
            .slice(0, 800),
    };
}

function read(dir) {
    const path = file(dir);
    assert(regular(path).size <= 8 * 1024 * 1024, "oversized progress journal");
    return readFileSync(path, "utf8");
}

export function verifyProgress(dir, record) {
    const events = [opened(record), ...record.steps.flatMap((s) => [started(s), ended(s)])];
    assert.equal(read(dir), events.map(line).join(""), "inconsistent progress journal");
}

export function progress(dir) {
    const lines = read(dir).split("\n");
    const truncated = Boolean(lines.pop());
    const [first, ...events] = lines.map((entry) => JSON.parse(entry));
    assert.equal(first.event, "open");
    return {
        ...first,
        active: running(first.execution),
        truncated,
        last: events.at(-1) ?? first,
        completed: events.filter((e) => e.event === "end").length,
        failures: events.filter((e) => e.status === "failed"),
    };
}

export function nodeDigest() {
    return sha256(readFileSync("/proc/self/exe"));
}

export function verifyExit(exit, report, digest) {
    assert(report.supervised && exit?.sealed, "unconfirmed controller exit");
    assert.match(digest, /^[a-f0-9]{64}$/);
    assert.equal(exit.reportSha256, digest, "exit belongs to a different report");
    assert.equal(exit.pid, report.execution.pid);
    assert.equal(exit.observer, report.execution.ppid);
    assert.deepEqual([exit.signal, exit.forwarded], [null, null], "controller interrupted");
    assert([0, 2, 3].includes(exit.code));
    assert.equal(exit.code, report.exitCode);
}
