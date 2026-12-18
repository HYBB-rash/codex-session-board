import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
    accessSync,
    constants,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    realpathSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { cost } from "./cost.mjs";
import { coverage, describeCoverage } from "./coverage.mjs";
import { conclusion, decision, exitCode, outcomes, plan } from "./decision.mts";
import { interactions } from "./languages.mjs";
import { beginProgress, describeError, verifyProgress } from "./progress.mjs";
import { diagnosis } from "./signals.mts";
import { regular, sha256 } from "./workspace.mjs";

export { outcomes };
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
        { flag: "wx", mode: 0o600, flush: true },
    );
}

export function publish(file, value) {
    const staged = `${file}.${randomUUID()}.tmp`;
    save(staged, value);
    try {
        execFileSync("/usr/bin/mv", ["--no-copy", "--update=none-fail", "-T", "--", staged, file], {
            timeout: 10000,
            stdio: "pipe",
        });
    } finally {
        rmSync(staged, { force: true });
    }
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
    const file = join(dir, "report.json");
    regular(file);
    const bytes = readFileSync(file);
    const report = JSON.parse(bytes.toString("utf8"));
    assert.deepEqual(report.artifacts, artifacts(dir), "evidence or artifact changed");
    assert([3, 4].includes(report.schemaVersion), "unsupported evidence schema");
    if (report.schemaVersion === 4) {
        if (report.execution) verifyProgress(dir, report);
        if (report.invocation)
            assert.deepEqual(json(join(dir, "invocation.json")), report.invocation);
        if (report.cost) assert.deepEqual(cost(report), report.cost, "incorrect maintenance cost");
        if (Object.hasOwn(report, "diagnostic"))
            assert.deepEqual(
                report.diagnostic,
                diagnosis(report),
                "inconsistent incident assessment",
            );
        assert(Object.hasOwn(outcomes, report.status));
        const proof = decision(report, report.status);
        assert.deepEqual(report.decision, proof, "decision mismatch");
        assert.equal(report.exitCode, exitCode(report.status, proof.reviewEligible));
        assert.equal(report.conclusion, conclusion(report.status, proof.reviewEligible));
    }
    const path = join(dir, "summary.md");
    regular(path);
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        readFileSync(path),
    );
    const suffix = reportFooter(sha256(bytes));
    assert(text.endsWith(suffix), "summary refers to another report");
    assert.equal(sha256(text.slice(0, -suffix.length)), report.summarySha256, "summary changed");
    return report;
}

export function windowErrors(stdout) {
    const errors = [];
    for (const line of stdout.split("\n")) {
        if (!/^\{"phase":"(ownership-lost|failure|cleanup)"/.test(line)) continue;
        const event = JSON.parse(line);
        if (event.phase !== "cleanup" || event.value?.success !== true) errors.push(event);
    }
    return errors;
}

function requireWindowHealth(stdout, stage) {
    const events = windowErrors(stdout);
    if (!events.length) return;
    stage.windowErrors = events;
    const { phase, value } = events[0];
    const message =
        phase === "ownership-lost"
            ? "官方监听或连接归属失效，已拒绝候选。请先核实宿主和套接字，再从新窗口复验。"
            : `${value?.name}: ${String(value?.message ?? "cleanup failed")
                  .split("\n")[0]
                  .slice(0, 480)}`;
    throw Error(`${stage.name} ${message} 见 ${stage.log}`);
}

function invocable(cwd, program, env = process.env) {
    const dirs = program.includes("/") ? [""] : (env.PATH ?? "/bin:/usr/bin").split(":");
    return dirs.some((dir) => {
        const file = resolve(cwd, dir, program);
        try {
            accessSync(file, constants.X_OK);
            return statSync(file).isFile();
        } catch {
            return false;
        }
    });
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
            stdio: ["ignore", "pipe", "pipe"],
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
    if (
        /^(before|after|installed|selected|published)(-zh)?-(reference|candidate|rpm-\d+-\d+-\d+)$/.test(
            stage.name,
        )
    )
        requireWindowHealth(stdout ?? "", stage);
    if (error) throw error;
    if ([126, 127].includes(status) && !invocable(cwd, program, env))
        throw Object.assign(Error(`unavailable executable: ${program}; see ${stage.log}`), {
            code: "ERR_TOOL_UNAVAILABLE",
        });
    if (signal || !accept.includes(status))
        throw Error(`${stage.name} exited ${signal ?? status}; see ${stage.log}`);
    return { status, stdout };
}

function guardSummary(fixture) {
    const rows = ["受测源码的入口夹具（模拟同源页面，不是官方窗口）："];
    for (const { renderer, windowRpc, menuQueried, menuFound } of Object.values(fixture)) {
        const menu = !menuQueried ? "未查询" : menuFound ? "匹配模拟按钮" : "未匹配";
        rows.push(`${inline(renderer)}：窗口 RPC ${windowRpc ? "可选" : "不可选"}，菜单${menu}。`);
    }
    rows.push("请独立核对官方包准入、侧栏入口和窗口 RPC，不要直接登记观察到的路径。");
    return rows;
}

function inspectionSummary(record, rows) {
    if (record.feed)
        rows.push(
            `签名仓库修订 ${record.feed.revision} · ${record.feed.file} · SHA-256 ${record.feed.sha256}。仅按需检查，不安装。`,
        );
    if (record.selection?.entryVersion)
        rows.push(
            `桌面入口 ${record.selection.entryVersion} → 当前运行时 ${record.access.installed.version}；入口和选中版本分别核对。`,
        );
    if (record.access?.installed.status === "not-installed")
        rows.push("未安装增强层，不推断其他用户的安装情况。");
    if (record.lab) {
        rows.push(
            `已验签的临时 RPM：${record.lab.owner}，私有安装归属与 ${record.lab.entries} 个应用条目已核实，未替换本机安装。`,
            `目标正式准入（维修前）：受测启动器 ${record.access.candidate.status}，本机选中版本 ${record.access.installed.status}。隔离验证不授权正式启动。`,
        );
        if (record.scan) rows.push("admission.json 为审核数据，不能直接用于日常安装。");
    }
    if (record.inspection) {
        const { drift, guardFixture } = record.inspection;
        rows.push("未准入构建仅作静态检查，没有启动、绑定或维修。观察到的摘要不构成信任凭据。");
        if (guardFixture) rows.push(...guardSummary(guardFixture));
        if (drift)
            rows.push(
                `静态变化（详见 analysis.json）：${Object.entries(drift)
                    .map(([role, keys]) => `${role}: ${keys.join(", ") || "未见变化"}`)
                    .join("；")}`,
            );
    }
}

function inline(text) {
    const plain = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replaceAll("`", "ʼ");
    return `\`${plain}\``;
}

function symptom({ rows, mode, commands }) {
    return `菜单项：${rows.join("、")}；原生模式${mode === null ? "不可读" : "可读"}，命令${commands ? "可用" : "不可用"}`;
}

function observations(windows) {
    const rows = [];
    for (const [
        phase,
        { version, status, continuity, state, locale, localeFixture },
    ] of Object.entries(windows ?? {})) {
        const details = continuity
            ? `切换 ${continuity.visits.length} 次（${interactions(continuity)
                  .map((x) => `${x.choice} 鼠标 ${x.mouse}/键盘 ${x.keyboard}`)
                  .join(
                      "；",
                  )}），抽屉 ${continuity.visits.filter((x) => x.drawer).length} 次，重挂 ${continuity.visits.filter((x) => x.remounted).length} 次，中断 ${continuity.interrupts} 次，草稿保留，Ctrl+K 打开／拦截／恢复通过`
            : symptom(state);
        const label = phase === "selected-candidate" ? "当前安装版（只读挂载）" : phase;
        rows.push(
            `${label} (${version} · ${locale ?? "未标注"}${localeFixture ? "，离线语言夹具" : ""})：${status} ${details}`,
        );
    }
    return rows;
}

function repairSummary(repair) {
    return [
        `任务 ${repair.taskId} · ${repair.reused ? "复用已审查编辑，重跑验证" : "本次生成"}`,
        repair.method === "verified-profile"
            ? "确定性适配：由控制器绑定受信 RPM 和唯一入口，Agent 无编辑权限。"
            : "受限维修：仅采纳经适配器复核的结构化提案。",
        `编辑范围：${repair.files?.join("、") ?? "未核实"}`,
        `补丁：repair.patch · SHA-256 ${repair.patchSha256}`,
    ];
}

function explainDiagnosis(record, rows) {
    if (record.diagnostic) {
        const { certainty, hypotheses, next } = record.diagnostic;
        rows.push(
            `${certainty === "unresolved" ? "可能原因（未定）" : "已观察到的环节"}：${hypotheses.join("、")}。${next}`,
        );
    }
}

function summary(record) {
    const { baseline, version, official, repair, candidate, blocked, steps } = record;
    const installed = record.access?.installed;
    const rows = [
        `# ${record.conclusion} · Fedora 原生模式与抽屉`,
        `受测源码 ${version ?? "未知"} · ${baseline ?? "未核实"}${record.historical ? "（历史回放，不替换现行产品）" : ""}`,
        `官方 RPM：${official?.reference.version ?? "?"} → ${official?.candidate.version ?? "?"}；安装启动器 ${installed?.version ?? ""}：${installed?.status ?? "未核实"}`,
        `耗时 ${(record.durationMs / 1000).toFixed(1)} 秒 · 维修 Agent ${record.agentCalls} 次`,
        "窗口验证仅限隔离环境、临时身份和回环模型。没有批准发布、替换日常安装或合并产品补丁。",
    ];
    explainDecision(record, rows);
    explainCosts(record.cost, rows);
    rows.push(...describeCoverage(record.coverage));
    inspectionSummary(record, rows);
    if (record.interrupted?.length)
        rows.push(`已隔离无终态的运行：${record.interrupted.join("、")}。未采信遗留结果。`);
    rows.push(...observations(record.windows));
    if (blocked)
        rows.push(`阻塞：${inline(blocked.split("\n")[0].slice(0, 1000))}，详见 failure.log。`);
    explainDiagnosis(record, rows);
    if (repair) rows.push(...repairSummary(repair));
    if (record.preparation)
        rows.push(
            `发行版未覆盖全部请求构建；直接打包已验证的源码树 ${record.preparation.tree}，未维修、未修改产品。`,
        );
    if (candidate)
        rows.push(
            `候选：${inline(candidate.path)} · SHA-256 ${candidate.sha256}`,
            "仅供审查，是否具备当前审批资格须用外部摘要复核。正式安装未切换。如原增强入口不再兼容，使用官方原版入口。",
            `独立验收：${record.gate?.automated ?? 0} 项自动断言通过。releaseReady=false，现场和正式发布门槛仍未通过。`,
        );
    rows.push(
        "## 检查",
        steps.map((s) => `- ${s.name}: ${s.status} (${s.durationMs} ms)`).join("\n"),
    );
    return `${rows.join("\n\n")}\n`;
}

function reportFooter(digest) {
    return `\n报告 SHA-256：${digest}\n`;
}

function complete(dir, record, start, status, blocked) {
    assert(Object.hasOwn(outcomes, status));
    if (status === "blocked") delete record.candidate;
    else {
        assert(record.steps.length && record.steps.every((x) => x.status === "pass"));
        assert.equal(Boolean(record.candidate), status === "pending");
        if (status !== "pending") assert.equal(plan(record), status);
    }
    const proof = decision(record, status);
    Object.assign(record, {
        status,
        decision: proof,
        conclusion: conclusion(status, proof.reviewEligible),
        exitCode: exitCode(status, proof.reviewEligible),
        blocked,
        durationMs: Math.round(performance.now() - start),
        finishedAt: new Date().toISOString(),
    });
    record.diagnostic = diagnosis(record);
    record.cost = cost(record);
    record.coverage = coverage(record);
    record.artifacts = artifacts(dir);
    const body = summary(record);
    record.summarySha256 = sha256(body);
    const bytes = `${JSON.stringify(record, null, 2)}\n`;
    const text = body + reportFooter(sha256(bytes));
    save(join(dir, "summary.md"), text);
    publish(join(dir, "report.json"), bytes);
    if (!record.supervised) console.log(`${text}\n${dir}/report.json`);
    return record.exitCode;
}

export function begin(state = defaultState) {
    const root = privateDirectory(resolve(state));
    const dir = mkdtempSync(join(privateDirectory(join(root, "runs")), `${Date.now()}-`));
    const log = privateDirectory(join(dir, "logs"));
    const start = performance.now();
    const record = {
        schemaVersion: 4,
        scope: "fedora-x64-native-modes",
        startedAt: new Date().toISOString(),
        agentCalls: 0,
        releaseReady: false,
        steps: [],
    };
    const events = beginProgress(dir, record);
    function step(name, run) {
        assert.match(name, /^[a-z\d-]+$/);
        const tick = performance.now();
        const stage = { name, startedAt: new Date().toISOString(), status: "failed" };
        record.steps.push(stage);
        events.start(stage);
        console.error(`[maintenance] ${name}`);
        let result, failure;
        try {
            result = run(stage);
            stage.status = "pass";
        } catch (error) {
            stage.error = describeError(error);
            failure = error;
        }
        stage.durationMs = Math.round(performance.now() - tick);
        try {
            events.end(stage);
        } catch (error) {
            if (!stage.error) throw error;
            stage.journalError = describeError(error);
        }
        if (stage.error) throw failure;
        return result;
    }
    const command = (name, cwd, program, args, options = {}) =>
        step(name, (stage) => execute(log, stage, cwd, program, args, options));
    const run = { root, dir, record, step, command, finish };
    function finish(status, blocked) {
        try {
            return complete(dir, record, start, status, blocked);
        } finally {
            run.release?.();
        }
    }
    return run;
}

function explainCosts(cost, rows) {
    const { calls, automaticRetries, callsWithoutUsage, reportedUsage } = cost.agent;
    const tokens = !calls
        ? "本次未消费 Agent Token"
        : reportedUsage
          ? `已记录 Token 输入 ${reportedUsage.input_tokens}（缓存 ${reportedUsage.cached_input_tokens ?? "未知"}）／输出 ${reportedUsage.output_tokens}`
          : "Token 不可得";
    rows.push(
        `Agent 自动重试 ${automaticRetries} 次；${tokens}；${callsWithoutUsage} 次未取得用量。执行内人工干预 0 次。`,
    );
    rows.push(
        `同一控制器此前执行相同参数 ${cost.priorSameCommand.length} 次，不能据此推断操作者或输入字节未变；本次显式请求重试：${cost.explicitRetry ? "是" : "否"}。`,
    );
}

function explainDecision(record, rows) {
    const proof = record.decision;
    rows.push(
        `目标构建上的源码：${proof.source}；正式发行版 ${record.published?.version ?? ""}：${proof.published}；选中运行时：${proof.selected}；入口转交：${proof.desktop}。`,
        `本机更新（目标构建）：${proof.localUpdate}；整组是否需发布：${proof.publication}；维护动作：${proof.maintenance}。`,
    );
    if (record.published)
        rows.push(
            `发行基线由维护者显式指认，独立 SHA-256 ${record.published.sha256}；不证明所有用户已安装。`,
        );
    if (proof.published === "unknown")
        rows.push(
            record.published
                ? "发行包身份已核对，但行为验证未完成，不能宣告已发行产品兼容。"
                : "缺少已发布基线的独立证据，不能推断已发布产品兼容。",
        );
    if (record.status === "blocked")
        rows.push("不要切换安装或使用本次产物；若增强入口不可用，请保留并使用官方原版入口。");
    if (proof.localUpdate === "required")
        rows.push(
            "本机原增强层在目标构建上不可用。先使用官方入口；取得可信发行包后从新版解包目录更新。",
        );
    if (record.collection?.excluded?.length)
        rows.push(`已剔除被拒登记：${record.collection.excluded.join("、")}。未继承其审批资格。`);
    if (proof.localUpdate === "required" && proof.published === "supported")
        rows.push(
            "若现用官方版本不同，先经官方渠道升级到已验证的目标构建，再从已验证发行包更新增强层。若发行版更旧，需人工核对回退，不要自动降级。",
        );
    if (proof.maintenance === "inspect-source")
        rows.push("发行版可用，开发源码未通过。先检查源码差异，未重复维修。");
}
