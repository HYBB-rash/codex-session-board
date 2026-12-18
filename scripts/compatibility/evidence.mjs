import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    realpathSync,
    writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { regular, sha256 } from "./workspace.mjs";

export const outcomes = { compatible: "无需更新", pending: "待人工审批", blocked: "已阻塞" };
export const defaultState = join(
    process.env.XDG_STATE_HOME || join(homedir(), ".local/state"),
    "codex-enhancer",
    "compatibility",
);

export function privateDirectory(path) {
    mkdirSync(path, { recursive: true, mode: 0o700 });
    assert.equal(realpathSync(path), path);
    const info = lstatSync(path);
    assert(
        info.isDirectory() && info.uid === process.getuid() && !(info.mode & 0o077),
        `maintenance state must be private: ${path}`,
    );
    return path;
}

export function save(file, value) {
    writeFileSync(
        file,
        typeof value === "string" || Buffer.isBuffer(value)
            ? value
            : `${JSON.stringify(value, null, 2)}\n`,
        { flag: "wx", mode: 0o600 },
    );
}

export function json(path) {
    regular(path);
    return JSON.parse(readFileSync(path, "utf8"));
}

function artifacts(root, folder = "") {
    const hashes = {};
    for (const name of readdirSync(join(root, folder)).sort()) {
        const relative = join(folder, name);
        if (["report.json", "summary.md"].includes(relative)) continue;
        const file = join(root, relative);
        if (lstatSync(file).isDirectory()) Object.assign(hashes, artifacts(root, relative));
        else {
            regular(file);
            hashes[relative] = sha256(readFileSync(file));
        }
    }
    return hashes;
}

export function verifyEvidence(dir) {
    const report = json(join(dir, "report.json"));
    assert.deepEqual(report.artifacts, artifacts(dir), "evidence or artifact changed");
    return report;
}

function execute(log, stage, cwd, program, args, options) {
    const { seconds = 240, accept = [0], env } = options;
    const processResult = spawnSync(
        "/usr/bin/timeout",
        ["-k", "5s", `${seconds}s`, program, ...args],
        {
            cwd,
            encoding: "utf8",
            env,
            timeout: (seconds + 10) * 1000,
            killSignal: "SIGKILL",
            maxBuffer: 8 * 1024 * 1024,
        },
    );
    const { status, signal, error, stdout, stderr } = processResult;
    Object.assign(stage, {
        program,
        args,
        exitCode: status,
        signal,
        seconds,
        log: `logs/${stage.name}.log`,
    });
    save(join(log, `${stage.name}.log`), [stdout, stderr].join("\n"));
    if (error) throw error;
    if (signal || !accept.includes(status))
        throw Error(`${stage.name} exited ${signal ?? status}; see ${stage.log}`);
    return { status, stdout };
}

function inspectionSummary(record, rows) {
    if (record.inspection) {
        const { drift } = record.inspection;
        rows.push("未准入构建仅作静态检查，没有启动、绑定或维修。观察到的摘要不构成信任凭据。");
        if (drift)
            rows.push(
                `静态变化（详见 analysis.json）：${Object.entries(drift)
                    .map(([role, keys]) => `${role}: ${keys.join(", ") || "未见变化"}`)
                    .join("；")}`,
            );
    }
}

function summary(record) {
    const { status, baseline, version, official, repair, candidate, blocked, steps } = record;
    const rows = [
        `# ${outcomes[status]} · Fedora 原生模式与抽屉`,
        `产品 ${version ?? "未知"} · ${baseline ?? "未核实"}`,
        `官方 RPM：${official?.reference.version ?? "?"} → ${official?.candidate.version ?? "?"}；当前安装启动器：${record.access?.installed.status ?? "未核实"}`,
        `耗时 ${(record.durationMs / 1000).toFixed(1)} 秒 · 维修 Agent ${record.agentCalls} 次`,
        "仅隔离官方窗口、临时身份和回环模型。没有批准发布、替换日常安装或合并产品补丁。",
    ];
    for (const [phase, { version, status, continuity }] of Object.entries(record.windows ?? {})) {
        const details = continuity
            ? `切换 ${continuity.visits.length} 次，抽屉 ${continuity.visits.filter((x) => x.drawer).length} 次，中断 ${continuity.interrupts} 次`
            : "";
        rows.push(`${phase} (${version})：${status} ${details}`);
    }
    inspectionSummary(record, rows);
    if (blocked) rows.push(`阻塞：${blocked}`);
    if (repair)
        rows.push(
            `任务 ${repair.taskId} · ${repair.reused ? "复用已审查编辑，重跑验证" : "本次生成"}`,
            repair.reason,
            `补丁：repair.patch · SHA-256 ${repair.patchSha256}`,
        );
    if (candidate)
        rows.push(
            `候选：${candidate.path} · SHA-256 ${candidate.sha256}`,
            "releaseReady=false。现场和正式发布门槛仍未通过。",
        );
    rows.push(
        "## 检查",
        steps.map((s) => `- ${s.name}: ${s.status} (${s.durationMs} ms)`).join("\n"),
    );
    return `${rows.join("\n\n")}\n`;
}

function complete(dir, record, start, status, blocked) {
    assert(Object.hasOwn(outcomes, status));
    if (status === "blocked") delete record.candidate;
    else {
        assert(record.steps.length && record.steps.every((x) => x.status === "pass"));
        assert.equal(Boolean(record.candidate), status === "pending");
    }
    Object.assign(record, {
        status,
        conclusion: outcomes[status],
        blocked,
        durationMs: Math.round(performance.now() - start),
        finishedAt: new Date().toISOString(),
    });
    record.artifacts = artifacts(dir);
    save(join(dir, "report.json"), record);
    const text = summary(record);
    save(join(dir, "summary.md"), text);
    console.log(`${text}\n${dir}/report.json`);
    return status === "blocked" ? 2 : 0;
}

export function begin(state = defaultState) {
    const root = privateDirectory(resolve(state));
    const dir = mkdtempSync(join(privateDirectory(join(root, "runs")), `${Date.now()}-`));
    const log = privateDirectory(join(dir, "logs"));
    const start = performance.now();
    const record = {
        schemaVersion: 2,
        scope: "fedora-x64-native-modes",
        startedAt: new Date().toISOString(),
        agentCalls: 0,
        releaseReady: false,
        steps: [],
    };
    function step(name, run) {
        assert.match(name, /^[a-z\d-]+$/);
        const tick = performance.now();
        const stage = { name, startedAt: new Date().toISOString(), status: "failed" };
        record.steps.push(stage);
        console.error(`[maintenance] ${name}`);
        try {
            const result = run(stage);
            stage.status = "pass";
            return result;
        } finally {
            stage.durationMs = Math.round(performance.now() - tick);
        }
    }
    const command = (name, cwd, program, args, options = {}) =>
        step(name, (stage) => execute(log, stage, cwd, program, args, options));
    const finish = (status, blocked) => complete(dir, record, start, status, blocked);
    return { root, dir, record, step, command, finish };
}
