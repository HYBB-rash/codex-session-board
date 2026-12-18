#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { diagnose } from "./compatibility/diagnosis.mjs";

const usage = `Usage:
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
    if (command === "check") check(args);
    else if (command === "repair") throw new Error("禁止根据外部任务或已有工作树直接授予候选资格");
    else throw new Error(usage);
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
}
