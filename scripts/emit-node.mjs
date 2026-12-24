import { existsSync, readdirSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";
import { installMessage } from "./install-message.mjs";

const root = join(import.meta.dirname, "..");
const ui = join(root, "src", "ui").replaceAll("\\", "/");

function fail(diagnostics) {
    console.error(ts.formatDiagnosticsWithColorAndContext(diagnostics, ts.createCompilerHost({})));
    process.exit(1);
}

const config = ts.getParsedCommandLineOfConfigFile(
    join(root, "tsconfig.json"),
    { noEmit: false, noCheck: true, listEmittedFiles: true },
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (diagnostic) => fail([diagnostic]) },
);
if (config.errors.length) fail(config.errors);

const nodeFiles = config.fileNames.filter((filename) => !filename.startsWith(`${ui}/`));
const result = ts.createProgram(nodeFiles, config.options).emit();
if (result.diagnostics.length) fail(result.diagnostics);
if (result.emitSkipped) throw new Error(installMessage("nodeOutput"));

const emittedFiles = new Set(result.emittedFiles.map((filename) => resolve(filename)));
const groups = readdirSync(config.options.rootDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
for (const group of new Set([...groups, "composer"])) {
    const output = join(config.options.outDir, group);
    if (!existsSync(output)) continue;
    for (const entry of readdirSync(output, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile() || !/\.jsx?$/.test(entry.name)) continue;
        const filename = resolve(entry.parentPath, entry.name);
        if (!emittedFiles.has(filename)) unlinkSync(filename);
    }
}
