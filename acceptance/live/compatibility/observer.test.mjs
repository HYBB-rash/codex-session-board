import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { json } from "../../../scripts/compatibility/evidence.mjs";

const cli = "scripts/compatibility-maintenance.mjs";
function state(t) {
    const root = mkdtempSync(join(tmpdir(), "observer-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    return root;
}

test("a blocked controller leaves its actual exit and a diagnostic that cannot approve", (t) => {
    const root = state(t);
    const launch = spawnSync(process.execPath, [cli, "run", "--state-dir", root], {
        encoding: "utf8",
        timeout: 10000,
    });
    assert.equal(launch.status, 2, launch.stderr);
    const [id] = readdirSync(join(root, "runs"));
    const dir = join(root, "runs", id);
    const check = spawnSync(process.execPath, [cli, "inspect", "--run-dir", dir], {
        encoding: "utf8",
        timeout: 5000,
    });
    assert.equal(check.status, 2, check.stderr);
    const result = JSON.parse(check.stdout);
    assert.equal(result.inspectionOnly, true);
    assert.equal(result.observer.signal, null);
    assert.equal(result.observer.code, 2);
    assert.equal(result.observer.pid, json(join(dir, "report.json")).execution.pid);
    assert.equal(result.sealed, true);
    assert.equal(result.confirmed, true);
    assert.equal(result.releaseReady, false);
});

test("actual wait status distinguishes SIGTERM and explicit 143", async () => {
    const { observedExit } = await import("../../../scripts/compatibility/observer.mjs");
    for (const [code, signal] of [
        [143, null],
        [null, "SIGTERM"],
    ]) {
        const child = spawn(
            process.execPath,
            ["-e", signal ? 'process.kill(process.pid,"SIGTERM")' : "process.exit(143)"],
            { stdio: "ignore" },
        );
        const info = await observedExit(child);
        assert.equal(info.code, code);
        assert.equal(info.signal, signal);
    }
});

test("a complete-looking report cannot overrule its actual supervisor and wait status", async () => {
    const { verifyExit } = await import("../../../scripts/compatibility/progress.mjs");
    const pin = "f".repeat(64);
    const receipt = { execution: { pid: 41, ppid: 40 }, supervised: true, exitCode: 0 };
    const exit = {
        pid: 41,
        observer: 40,
        sealed: true,
        reportSha256: pin,
        code: 0,
        signal: null,
        forwarded: null,
    };
    verifyExit(exit, receipt, pin);
    for (const change of [
        { pid: 40 },
        { observer: 39 },
        { sealed: false },
        { reportSha256: "a".repeat(64) },
        { code: 143 },
        { signal: "SIGTERM" },
        { forwarded: "SIGINT" },
    ]) {
        assert.throws(() => verifyExit({ ...exit, ...change }, receipt, pin));
    }
    assert.throws(() => verifyExit(null, receipt, pin));
    assert.throws(() => verifyExit(exit, { ...receipt, supervised: false }, pin));
});
