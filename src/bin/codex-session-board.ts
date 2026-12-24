#!/usr/bin/env node

import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadCliConfig, migrateSections } from "../compat/cli/config.js";
import { connectBoard, stopBoard } from "../compat/client.js";
import { serveMcp } from "../compat/mcp.js";
import { assetsDirectory, object } from "../compat/operations.js";
import { initializeCommandLocale } from "../i18n/command/locale.js";
import {
    windowStateDir as defaultStateDir,
    stateDir as legacyStateDir,
} from "../installer/paths.js";
import { migrateLegacyBoard, rollbackLegacyMigration } from "../migration/legacy.js";
import { reportCliFailure } from "./report-cli-failure.js";

const commands = "serve|stop|mcp|scan|migrate|migrate-sections|check-sections";
const options = {
    help: { type: "boolean", short: "h" },
    version: { type: "boolean", short: "V" },
    config: { type: "string" },
    "state-dir": { type: "string" },
    "source-config": { type: "string" },
    output: { type: "string" },
    rollback: { type: "string" },
} as const;

function version(): string {
    return readFileSync(join(assetsDirectory, "version.txt"), "utf8").trim();
}

function checkSections(value: unknown) {
    const data = object<"health" | "states" | "offline">(value);
    const health = object<
        "nativeVerified" | "sectionBindings" | "nativeError" | "deferredSectionError"
    >(data?.health);
    const states = object(data?.states);
    if (!states || data?.offline === true || health?.nativeVerified !== true) {
        throw new Error(
            typeof health?.nativeError === "string"
                ? health.nativeError
                : "当前 Codex 窗口尚未确认本机原生分区",
        );
    }
    const bindings = Array.isArray(health.sectionBindings) ? health.sectionBindings : [];
    const sectionIds = new Set<string>();
    const expected = Object.entries(states).filter(
        ([state]) =>
            state !== "deferred" ||
            bindings.some((binding) => object<"state">(binding)?.state === state),
    );
    const ids = expected.map(([state, label], index) => {
        const binding = object<"state" | "label" | "sectionId">(bindings[index]);
        if (
            binding?.state !== state ||
            binding.label !== label ||
            typeof binding.sectionId !== "string" ||
            !binding.sectionId.trim() ||
            sectionIds.has(binding.sectionId)
        ) {
            throw new Error("当前 Codex 窗口返回的本机原生分区绑定无效");
        }
        sectionIds.add(binding.sectionId);
        return { state, label, sectionId: binding.sectionId };
    });
    if (!ids.length || ids.length !== bindings.length)
        throw new Error("当前 Codex 窗口返回的本机原生分区数无效");
    return {
        app: "codex-session-board",
        version: version(),
        hostId: "local",
        nativeCatalogVerified: true,
        bindings: ids,
        ...(typeof health.deferredSectionError === "string"
            ? { deferredSectionError: health.deferredSectionError }
            : {}),
    };
}

function reply(result: unknown) {
    console.log(JSON.stringify(result));
}

type BoardArgs = ReturnType<typeof parseArgs<{ options: typeof options; allowPositionals: true }>>;

async function migrate(values: BoardArgs["values"], stateDir: string) {
    const location = join(stateDir, "session-board");
    const destination = resolve(values.output ?? join(location, "legacy-migration"));
    if (values.rollback) {
        if (values["source-config"]) throw new Error("迁移回退与源导入必须分开执行");
        reply({ backup: rollbackLegacyMigration(destination, values.rollback) });
        return;
    }
    if (!values["source-config"]) throw new Error("migrate 要求 --source-config");
    mkdirSync(location, { recursive: true, mode: 0o700 });
    reply(
        await migrateLegacyBoard({
            sourceConfig: resolve(values["source-config"]),
            destination,
        }),
    );
}

async function execute(args: BoardArgs) {
    const { positionals, values } = args;
    const command = positionals[0] ?? "serve";
    const { CODEX_SESSION_BOARD_CONFIG, CODEX_ENHANCER_STATE_DIR } = process.env;
    const config = values.config ?? CODEX_SESSION_BOARD_CONFIG;
    const configFile = config ? resolve(config) : undefined;
    const configured = command === "migrate-sections" ? {} : loadCliConfig(configFile);
    const stateDir = resolve(
        values["state-dir"] ??
            configured.stateDir ??
            CODEX_ENHANCER_STATE_DIR ??
            (command === "migrate" ? legacyStateDir : defaultStateDir),
    );
    if (command === "migrate") return migrate(values, stateDir);
    if (command === "migrate-sections") {
        if (!configFile || !values.output)
            throw new Error("migrate-sections 要求 --config 和 --output");
        reply(migrateSections(configFile, resolve(values.output)));
        return;
    }
    if (command === "mcp") {
        const request = async (path: string, body?: object) =>
            (await connectBoard(stateDir)).request(path, body);
        await serveMcp(
            { request, version: version(), legacy: configured.legacy ?? false },
            process.stdin,
            process.stdout,
        );
        return;
    }
    await dispatchService(command, stateDir, configFile);
}

async function dispatchService(command: string, stateDir: string, config: string | undefined) {
    if (command === "stop") return reply(await stopBoard(stateDir));
    if (!["serve", "scan", "check-sections"].includes(command))
        throw new Error(`未知看板命令 ${command}`);
    const service = await connectBoard(stateDir);
    if (command === "serve")
        return reply({ url: service.url, running: true, started: false, config: config ?? null });
    const snapshot = await service.request("/api/sessions");
    reply(command === "scan" ? snapshot : checkSections(snapshot));
}

async function main() {
    const args = parseArgs({ options, allowPositionals: true });
    if (args.values.help)
        console.log(
            `codex-session-board [--config 文件] [--state-dir 目录] ${commands}\n连接到已启动的 Codex Enhancer 看板。`,
        );
    else if (args.values.version) console.log(`codex-session-board ${version()}`);
    else {
        if (args.positionals.length > 1) throw new Error("仅接受一个看板命令");
        await execute(args);
    }
}

initializeCommandLocale();
void main().catch(reportCliFailure);
