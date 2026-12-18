#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { audit } from "./compatibility/audit.mjs";
import { diagnose } from "./compatibility/diagnosis.mjs";
import { inspectRun, supervise } from "./compatibility/observer.mjs";
import { decline } from "./compatibility/refusal.mjs";

const usage = `Usage:
  node scripts/compatibility-maintenance.mjs run --reference-rpm FILE
    [--target-rpm FILE | --discover] [--target-sha256 HEX] [--baseline COMMIT] [--state-dir DIR] [--retry-blocked] [--force-agent]
    [--published-archive FILE --published-sha256 HEX]
    [--include-rpm EARLIER_RPM]... [--from-proposal SHA256:RUN_DIRECTORY]...
  --discover 验签官方仓库并下载。否则默认检查本机 Fedora x86_64 客户端；跨版本验证已发行或选中运行时需签名目标包。
  --published-archive 与 --published-sha256 同用：维护者确认稳定包已实际发行，摘要来自独立发布记录。未知时两者都省略。
  --include-rpm 和 --from-proposal 补充回归版本。只重取签名输入，不复用补丁、审批或授权降级。
  用干净 main 作现行判断。--baseline 指定祖先时仅作历史实验，--retry-blocked 仅在排除原因后使用。
  --force-agent 仅用于 P1.5 实证：确定性 profile 也必须生成真实 Agent 任务；不会把 profile 写权限交给 Agent。
  Exit 0: 无需更新 or 候选待人工审批 (never release); 2: 已阻塞; 3: 限定范围或需行动。
  用原控制器与独立保存的报告摘要复核，不会批准发布；缺少摘要不能取得当前资格：
  node scripts/compatibility-maintenance.mjs audit --run-dir DIR [--report-sha256 HEX]
  诊断未完成的任务，不授予资格：
  node scripts/compatibility-maintenance.mjs inspect --run-dir DIR
  Decline a proposal in this private state (no install, no release):
  node scripts/compatibility-maintenance.mjs decline --run-dir DIR --report-sha256 HEX
  Isolated synthetic Codex diagnostic only (never an approvable candidate):
  node scripts/compatibility-maintenance.mjs repair --probe --state-dir DIR
  Static diagnostics only:
  node scripts/compatibility-maintenance.mjs check --reference-index FILE --candidate-index FILE --out FILE`;
function values(args, required, optional = []) {
    const { values: parsed } = parseArgs({
        args,
        options: Object.fromEntries(
            [...required, ...optional].map((key) => [key, { type: "string" }]),
        ),
    });
    const missing = required.filter((key) => !parsed[key]);
    if (missing.length) throw new Error(`缺少参数：${missing.map((key) => `--${key}`).join(", ")}`);
    return parsed;
}
function writeJson(file, value) {
    mkdirSync(resolve(file, ".."), { recursive: true });
    writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}
function check(args) {
    const options = values(args, ["reference-index", "candidate-index", "out"]);
    let report;
    try {
        report = diagnose(
            ...["reference-index", "candidate-index"].map((k) =>
                JSON.parse(readFileSync(options[k], "utf8")),
            ),
        );
    } catch (error) {
        report = {
            schemaVersion: 2,
            decision: "blocked",
            reason: error.message,
            automaticallyEnablesBindings: false,
        };
    }
    writeJson(options.out, report);
    process.stdout.write(`${report.decision}\n`);
    if (report.decision === "blocked") process.exitCode = 2;
}
try {
    const [command, ...args] = process.argv.slice(2);
    if (command === "run") {
        const { values: options } = parseArgs({
            args,
            options: {
                "reference-rpm": { type: "string" },
                "target-rpm": { type: "string" },
                "target-sha256": { type: "string" },
                discover: { type: "boolean" },
                "published-archive": { type: "string" },
                "include-rpm": { type: "string", multiple: true },
                "from-proposal": { type: "string", multiple: true },
                "published-sha256": { type: "string" },
                baseline: { type: "string" },
                "state-dir": { type: "string" },
                "retry-blocked": { type: "boolean" },
                "force-agent": { type: "boolean" },
            },
        });
        process.exitCode = await supervise(options);
    } else if (command === "inspect") {
        const options = values(args, ["run-dir"]);
        const diagnostic = inspectRun(resolve(options["run-dir"]));
        console.log(JSON.stringify(diagnostic, null, 2));
        process.exitCode = diagnostic.exitCode;
    } else if (command === "--help") console.log(usage);
    else if (command === "decline") {
        const options = values(args, ["run-dir", "report-sha256"]);
        console.log(
            JSON.stringify(decline(resolve(options["run-dir"]), options["report-sha256"]), null, 2),
        );
    } else if (command === "audit") {
        const options = values(args, ["run-dir"], ["report-sha256"]);
        const receipt = audit(
            resolve(import.meta.dirname, ".."),
            resolve(options["run-dir"]),
            options["report-sha256"],
        );
        console.log(JSON.stringify(receipt, null, 2));
        process.exitCode = receipt.exitCode;
    } else if (command === "check") check(args);
    else if (command === "repair" && args[0] === "--probe") {
        const options = values(args.slice(1), ["state-dir"]);
        const { probe } = await import("../acceptance/live/compatibility/probe.mjs");
        await probe(options["state-dir"]);
    } else if (command === "repair")
        throw new Error("禁止根据外部任务或已有工作树直接授予候选资格");
    else throw new Error(usage);
} catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (["run", "inspect", "audit", "decline"].includes(process.argv[2])) {
        console.error(
            JSON.stringify({
                status: "blocked",
                conclusion: "已阻塞",
                reason,
                releaseReady: false,
            }),
        );
        process.exitCode = 2;
    } else {
        console.error(reason);
        process.exitCode = 1;
    }
}
