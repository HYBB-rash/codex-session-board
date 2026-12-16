#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { compareBuildIndexes } from "./composer-build-diff.mjs";

const usage = `Usage:
  node scripts/compatibility-maintenance.mjs check --reference-index FILE --candidate-index FILE --out FILE
  node scripts/compatibility-maintenance.mjs repair --workspace DIR --task FILE --out FILE [--budget SECONDS]`;
function readIndex(file) {
    const value = JSON.parse(readFileSync(file, "utf8"));
    if (value?.schemaVersion !== 1 || !value.build || !Array.isArray(value.records))
        throw new Error(`索引格式不受支持：${file}`);
    return value;
}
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
    const reference = readIndex(options["reference-index"]);
    const candidate = readIndex(options["candidate-index"]);
    const report = compareBuildIndexes(reference, candidate);
    const statuses = Object.values(report.capabilities ?? {}).flatMap(({ buildMatching }) =>
        buildMatching.flatMap(({ comparisons = [] }) => comparisons.map(({ status }) => status)),
    );
    const decision = statuses.includes("ambiguous")
        ? "repair-required-ambiguous"
        : statuses.includes("missing")
          ? "repair-required-missing"
          : statuses.includes("changed")
            ? "runtime-verification-required"
            : "no-static-change";
    writeJson(options.out, {
        schemaVersion: 1,
        decision,
        reference: reference.build,
        candidate: candidate.build,
        report,
        counts: Object.fromEntries(
            ["unchanged", "changed", "ambiguous", "missing"].map((status) => [
                status,
                statuses.filter((item) => item === status).length,
            ]),
        ),
        automaticallyEnablesBindings: false,
    });
    process.stdout.write(`${decision}\n`);
}
function safeWorkspace(path) {
    const workspace = realpathSync(path);
    if (!existsSync(join(workspace, ".git"))) throw new Error("维修工作区不是 Git 工作区");
    return workspace;
}
function repair(args) {
    const options = values(args, ["workspace", "task", "out"], ["budget"]);
    const workspace = safeWorkspace(options.workspace);
    const task = JSON.parse(readFileSync(options.task, "utf8"));
    if (task?.schemaVersion !== 1 || !task.decision?.startsWith("repair-required"))
        throw new Error("维修任务必须来自未通过的检查报告");
    const allowed = ["src/extensions/desktop/", "src/runtime/", "acceptance/live/compatibility/"];
    const schema = join(workspace, ".codex-maintenance-result.schema.json");
    writeJson(schema, {
        type: "object",
        additionalProperties: false,
        required: ["changedFiles", "summary", "tests"],
        properties: {
            changedFiles: { type: "array", items: { type: "string" } },
            summary: { type: "string" },
            tests: { type: "array", items: { type: "string" } },
        },
    });
    const prompt = [
        "You are a bounded compatibility repair agent.",
        "Read the task JSON and inspect only the official-build evidence it names.",
        `Allowed path prefixes: ${allowed.join(", ")}`,
        "Never edit product principles, release policy, package version, scripts, public contracts, or tests to weaken assertions.",
        "Run the exact failing test and report every changed path. Do not commit. Stop when the test passes or evidence is insufficient.",
        `Task JSON: ${options.task}`,
        `Workspace: ${workspace}`,
    ].join("\n");
    const result = spawnSync(
        "codex",
        [
            "exec",
            "--ephemeral",
            "--ignore-user-config",
            "--sandbox",
            "workspace-write",
            "--skip-git-repo-check",
            "--disable",
            "apps",
            "--disable",
            "plugins",
            "--disable",
            "memories",
            "--disable",
            "multi_agent_v2",
            "--output-schema",
            schema,
            "--output-last-message",
            join(workspace, ".codex-maintenance-result.json"),
            "--cd",
            workspace,
            "--config",
            `approval_policy="never"`,
            prompt,
        ],
        { cwd: workspace, encoding: "utf8", timeout: Number(options.budget ?? 900) * 1000 },
    );
    const outputFile = join(workspace, ".codex-maintenance-result.json");
    const output = existsSync(outputFile) ? JSON.parse(readFileSync(outputFile, "utf8")) : null;
    const changed = spawnSync("git", ["status", "--porcelain=v1"], {
        cwd: workspace,
        encoding: "utf8",
    });
    const changedFiles = changed.stdout.trim()
        ? changed.stdout
              .trim()
              .split("\n")
              .map((line) => line.slice(3))
        : [];
    const control = [".codex-maintenance-", "task.json"];
    const outside = changedFiles.filter(
        (file) =>
            !allowed.some((prefix) => file.startsWith(prefix)) &&
            !control.some((prefix) => file.startsWith(prefix)),
    );
    const report = {
        schemaVersion: 1,
        status: result.status === 0 && output && outside.length === 0 ? "candidate" : "blocked",
        exitCode: result.status,
        changedFiles,
        outsideAllowedPaths: outside,
        agent: output,
        stdout: result.stdout.slice(-4000),
        stderr: result.stderr.slice(-4000),
    };
    writeJson(options.out, report);
    if (report.status !== "candidate") process.exitCode = 2;
    process.stdout.write(`${report.status}\n`);
}
try {
    const [command, ...args] = process.argv.slice(2);
    if (command === "check") check(args);
    else if (command === "repair") repair(args);
    else throw new Error(usage);
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
}
