#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { compareBuildIndexes } from "./composer-build-diff.mjs";

const usage = `Usage:
  node scripts/compatibility-maintenance.mjs check --reference-index FILE --candidate-index FILE --out FILE`;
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
try {
    const [command, ...args] = process.argv.slice(2);
    if (command === "check") check(args);
    else if (command === "repair") throw new Error("禁止根据外部任务或已有工作树直接授予候选资格");
    else throw new Error(usage);
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
}
