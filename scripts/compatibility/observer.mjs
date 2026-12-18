import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { defaultState, json, privateDirectory, save, verifyEvidence } from "./evidence.mjs";
import { fileHash } from "./official.mjs";
import { progress, verifyExit } from "./progress.mjs";

export async function observedExit(child) {
    const startedAt = new Date().toISOString();
    let forwarded = null;
    const listeners = ["SIGINT", "SIGHUP", "SIGTERM"].map((signal) => {
        const send = () => {
            if (child.kill(signal)) forwarded ??= signal;
        };
        process.on(signal, send);
        return [signal, send];
    });
    try {
        const [code, signal] = await once(child, "close");
        return {
            pid: child.pid,
            observer: process.pid,
            startedAt,
            endedAt: new Date().toISOString(),
            code,
            signal,
            forwarded,
        };
    } finally {
        for (const [signal, send] of listeners) process.off(signal, send);
    }
}

export async function supervise(options) {
    const root = resolve(options["state-dir"] ?? defaultState);
    const child = fork(import.meta.filename, [], {
        execArgv: [],
        stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    const done = observedExit(child);
    let id;
    child.once("message", (value) => {
        id = value;
    });
    child.send(options);
    const result = await done;
    assert(
        typeof id === "string" && /^\d+-[A-Za-z0-9]+$/.test(id),
        "controller stopped before creating a run",
    );
    const path = join(root, "runs", id, "report.json");
    const sealed = existsSync(path);
    const folder = privateDirectory(join(root, "observations"));
    const reportSha256 = sealed ? fileHash(path) : null;
    const exit = { ...result, sealed, reportSha256 };
    save(join(folder, `${id}.json`), exit);
    const dir = join(root, "runs", id);
    assert(
        sealed,
        `controller did not confirm its report (${result.signal ?? result.code}); inspect ${dir}`,
    );
    const receipt = verifyEvidence(dir);
    verifyExit(exit, receipt, fileHash(path));
    console.log(`${readFileSync(join(dir, "summary.md"), "utf8")}\n${path}`);
    return result.code;
}

function confirmedExit(dir, report, observer) {
    if (!report || !observer) return false;
    try {
        verifyExit(observer, report, fileHash(join(dir, "report.json")));
        return true;
    } catch {
        return false;
    }
}

export function inspectRun(dir) {
    const id = basename(dir);
    assert.match(id, /^\d+-[A-Za-z0-9]+$/);
    const status = progress(dir);
    const report = existsSync(join(dir, "report.json")) ? verifyEvidence(dir) : null;
    const path = join(dir, "../../observations", `${id}.json`);
    const observer = existsSync(path) ? json(path) : null;
    if (observer) assert.equal(observer.pid, status.execution.pid);
    const confirmed = confirmedExit(dir, report, observer);
    return {
        inspectionOnly: true,
        releaseReady: false,
        sealed: Boolean(report),
        confirmed,
        recordedStatus: report?.status ?? null,
        diagnostic: report?.diagnostic ?? null,
        observer,
        progress: status,
        exitCode: confirmed && report.status !== "blocked" ? 3 : 2,
        next: report
            ? "仅供诊断。以独立保存的摘要运行 audit；不能凭观察日志批准。"
            : status.active === false
              ? "未封存，保留现场。排查退出记录后重跑原命令；若曾领取维修任务，须显式 --retry-blocked。"
              : "进程仍在运行或身份未知，不要接管或复用现场。",
    };
}

if (import.meta.main) {
    assert(process.send, "start the controller via the maintenance CLI");
    const [options] = await once(process, "message");
    const { maintain } = await import("./run.mjs");
    process.exitCode = await maintain(options, (dir) => process.send(basename(dir)));
}
