import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { readEntry, withArchive } from "../dist/installer/asar.js";
import { sha256 } from "../dist/installer/file-hash.js";
import { compareBuildIndexes } from "./composer-build-diff.mjs";
import { buildIndex, schemaVersion } from "./composer-build-index.mjs";

const usage = `Usage:
  node scripts/composer-build.mjs index --resources DIR --out DIR --platform PLATFORM --arch ARCH
    [--distribution FILE] [--reference-index FILE] [--confirmations FILE]
  node scripts/composer-build.mjs diff --reference-index FILE --candidate-index FILE [--out FILE]
  node scripts/composer-build.mjs source --index FILE --archive NAME --entry PATH
    [--factory ID] [--start OFFSET] [--resources DIR]`;

function readIndex(path) {
    const index = JSON.parse(readFileSync(path, "utf8"));
    if (index?.schemaVersion !== schemaVersion || !Array.isArray(index.records) || !index.build)
        throw new Error(`Unsupported native renderer build index: ${path}`);
    return index;
}

function options(args, { required, optional = [] }) {
    const { values } = parseArgs({
        args,
        options: Object.fromEntries(
            [...required, ...optional].map((option) => [option, { type: "string" }]),
        ),
    });
    const missing = required.filter((key) => !values[key]);
    if (missing.length)
        throw new Error(`Required options: ${missing.map((key) => `--${key}`).join(", ")}`);
    return values;
}

function createIndex(args) {
    const values = options(args, {
        required: ["resources", "out", "platform", "arch"],
        optional: ["distribution", "reference-index", "confirmations"],
    });
    const reference = values["reference-index"] && readIndex(values["reference-index"]);
    return buildIndex({ ...values, reference });
}

function printJson(value, file) {
    const output = `${JSON.stringify(value, null, 2)}\n`;
    if (file === undefined) process.stdout.write(output);
    else {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, output);
    }
}

function compare(args) {
    const values = options(args, {
        required: ["reference-index", "candidate-index"],
        optional: ["out"],
    });
    const comparison = compareBuildIndexes(
        readIndex(values["reference-index"]),
        readIndex(values["candidate-index"]),
    );
    printJson(comparison, values.out);
}

function printOriginal(args) {
    const values = options(args, {
        required: ["index", "archive", "entry"],
        optional: ["factory", "start", "resources"],
    });
    const { archive, entry, factory, start } = values;
    if (archive !== "app.asar" && archive !== "webview.asar")
        throw new Error("Unknown archive name");
    const index = readIndex(values.index);
    const matches = index.records.filter(
        (row) =>
            row.archive === archive &&
            row.entry === entry &&
            row.id === (factory ?? null) &&
            (start === undefined || String(row.start) === start),
    );
    if (matches.length !== 1)
        throw new Error(
            `Expected one indexed location, found ${matches.length}. Specify --start for multiple matches.`,
        );
    const [record] = matches;
    const resource = index.resources.find((row) => row.archive === archive && row.entry === entry);
    const path = join(values.resources ?? index.build.resources, archive);
    const bytes = withArchive(path, (file) => readEntry(file, entry));
    if (sha256(bytes) !== resource?.sha256)
        throw new Error(`Indexed resource SHA-256 mismatch for ${archive}:${entry}`);
    const raw = bytes.toString().slice(record.start, record.end);
    if (sha256(raw) !== record.sha256)
        throw new Error(`Indexed SHA-256 mismatch for ${archive}:${entry}`);
    process.stdout.write(raw);
}

function main([command, ...args]) {
    switch (command) {
        case "index":
            printJson(createIndex(args));
            break;
        case "diff":
            compare(args);
            break;
        case "source":
            printOriginal(args);
            break;
        case "--help":
            console.info(usage);
            break;
        default:
            throw new Error(usage);
    }
}

try {
    main(process.argv.slice(2));
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
