#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { desktopWorldSource } from "../extensions/desktop/world-source.js";
import { detect, findSystemApp, formatDetection } from "../installer/detect.js";
import { install } from "../installer/install.js";
import { launchAndConfirm } from "../installer/launch.js";
import {
    launchOfficial,
    officialStatus,
    stopOfficial,
    validateWindowsOptions,
} from "../installer/official/launch.js";
import { outputDir, stateDir } from "../installer/paths.js";
import { releasePlatform, releasePlatforms } from "../installer/release/manifest.js";
import { packageRelease } from "../installer/release/package.js";
import { activeRelease, selectRelease } from "../installer/release/store.js";
import { restore } from "../installer/restore.js";
import { formatStatus, status } from "../installer/status.js";
import { reportCliFailure } from "./report-cli-failure.js";

const command = process.argv[2];

type InPlaceInstaller = typeof import("../installer/in-place/index.js");
type InPlaceRoute = [
    argumentCount: 3 | 4 | 5,
    run: (installer: InPlaceInstaller, candidate?: string) => unknown,
];

function switchInPlaceRelease(installer: InPlaceInstaller, candidate?: string) {
    return `看板版本 ${installer.adjustInPlaceRelease(candidate)}。请从原图标重启 Codex。`;
}

const inPlaceRoutes = new Map<string, InPlaceRoute>([
    ["in-place-check", [3, (installer) => installer.runInPlaceCheck()]],
    ["purge-in-place-data", [3, (installer) => ({ removed: installer.purgeInPlaceData() })]],
    ["install", [4, (installer) => installer.installInPlace(dirname(outputDir))]],
    ["uninstall", [4, (installer) => installer.uninstallInPlace()]],
    ["status", [4, (installer) => installer.inPlaceStatus()]],
    ["update", [5, switchInPlaceRelease]],
    ["rollback", [4, switchInPlaceRelease]],
]);

async function runInPlace([argumentCount, run]: InPlaceRoute): Promise<void> {
    const installer = await import("../installer/in-place/index.js");
    const candidate = process.argv[4];
    if (process.argv.length !== argumentCount) throw new Error("原地安装命令参数无效");
    if (argumentCount === 5 && !candidate) throw new Error("请提供已解压的新版看板目录");
    const result = await run(installer, candidate);
    console.log(typeof result === "string" ? result : JSON.stringify(result));
}

function officialFlags(rest: readonly string[]): Map<string, string> {
    const values = new Map<string, string>();
    for (let index = 0; index < rest.length; index += 2) {
        const key = rest[index];
        const value = rest[index + 1];
        if (!key?.startsWith("--") || value === undefined)
            throw new Error("官方 Codex 启动参数必须成对出现");
        if (!["--app", "--data-dir", "--profile"].includes(key))
            throw new Error(`未知的官方 Codex 启动参数：${key}`);
        values.set(key, value);
    }
    return values;
}

function officialLaunchOptions(rest: readonly string[]) {
    const values = officialFlags(rest);
    const absolute = (key: string) => {
        const value = values.get(key);
        return value ? resolve(value) : undefined;
    };
    const profile = absolute("--profile");
    const app = absolute("--app");
    const dataDir = absolute("--data-dir") ?? profile;
    return {
        launch: {
            ...(app ? { appDir: app } : {}),
            ...(dataDir ? { dataDir } : {}),
            ...(profile ? { extraArgs: [`--user-data-dir=${profile}`] } : {}),
        },
        argv: [
            ...(app ? ["--app", app] : []),
            ...(dataDir ? ["--data-dir", dataDir] : []),
            ...(profile ? ["--profile", profile] : []),
        ],
    };
}

async function officialCheck(): Promise<object> {
    const { evaluate, sidebarContext, withOfficialAttachment } = await import(
        "../installer/official/attach.js"
    );
    return withOfficialAttachment(undefined, async ({ connection, port, page }) => {
        const window = await evaluate<{ ready: string; bridge: boolean }>(
            connection,
            `({ ready: document.readyState, bridge: typeof window.electronBridge === "object" })`,
        );
        const context = await sidebarContext(connection);
        return {
            port,
            page: { id: page.id, url: page.url },
            window,
            signedIn: Boolean(context.accountId && context.userId),
            sectionCount: context.sections.length,
            hosts: Object.keys(context.remoteHostNames ?? {}),
        };
    });
}

async function officialCloudProbe(args: readonly string[]): Promise<object> {
    if (args.length) throw new Error("official probe 不接受额外参数");
    const receiptDirectory =
        process.platform === "linux"
            ? resolve(
                  (await import("../installer/official/linux-install.js")).linuxOfficialRoot,
                  "state/official",
              )
            : undefined;
    const { sidebarContext, withOfficialAttachment, evaluate } = await import(
        "../installer/official/attach.js"
    );
    return withOfficialAttachment(
        undefined,
        async ({ connection }) => {
            const context = await sidebarContext(connection);
            return evaluate(
                connection,
                desktopWorldSource({
                    kind: "cloud",
                    action: "client-probe",
                    accountId: context.accountId,
                    userId: context.userId,
                }),
            );
        },
        undefined,
        receiptDirectory,
    );
}

function launcherOptions(rest: readonly string[]) {
    const index = rest.indexOf("--destination");
    const remaining = index < 0 ? rest : [...rest.slice(0, index), ...rest.slice(index + 2)];
    const options = officialLaunchOptions(remaining);
    if (process.platform === "win32") validateWindowsOptions(options.launch);
    if (index < 0) return { startArgs: options.argv };
    const destination = rest[index + 1];
    if (!destination) throw new Error("--destination 需要一个应用路径");
    return { destination, startArgs: options.argv };
}

const officialBoard = () => import("../installer/official/board.js");
const startOfficialApp = (args: readonly string[]) =>
    launchOfficial(officialLaunchOptions(args).launch);
const officialRoutes: Record<string, (args: readonly string[]) => unknown> = {
    launch: startOfficialApp,
    async start(args) {
        const launch = await startOfficialApp(args);
        if (process.platform === "darwin") execFileSync("/usr/bin/open", ["-a", launch.appDir]);
        const { startOfficialBoard } = await officialBoard();
        return { launch, service: await startOfficialBoard(launch.pid) };
    },
    serve: async () => (await officialBoard()).serveOfficialBoard(),
    async "install-launcher"(args) {
        const { installLauncher } = await import("../installer/official/launcher.js");
        return installLauncher(launcherOptions(args));
    },
    async status() {
        const { boardStatus } = await officialBoard();
        return { app: await officialStatus(), board: await boardStatus() };
    },
    async stop() {
        const board = await (await officialBoard()).stopOfficialBoard();
        return { stopped: { board, app: await stopOfficial() } };
    },
    check: officialCheck,
    probe: officialCloudProbe,
};
const officialUsage = Object.keys(officialRoutes).join("|");

function dispatchOfficial(action: string, args: readonly string[]) {
    const run = Object.hasOwn(officialRoutes, action) && officialRoutes[action];
    if (!run) throw new Error(`用法：codex-enhancer official ${officialUsage}`);
    return run(args);
}

async function runOfficial(args: readonly string[]): Promise<void> {
    const [action = "status", ...rest] = args;
    if (process.platform === "linux" && action === "desktop") {
        const [mode, ...links] = rest;
        if (mode !== "start" && mode !== "open-original") throw new Error("无效的桌面入口");
        const { runLinuxDesktopEntry } = await import("../installer/official/linux-command.js");
        return runLinuxDesktopEntry(mode, links);
    }
    if (!["linux", "darwin", "win32"].includes(process.platform))
        throw new Error("当前系统不支持 Codex 增强版启动器");
    const result =
        process.platform === "linux"
            ? await (await import("../installer/official/linux-command.js")).linuxOfficialCommand(
                  args,
                  dispatchOfficial,
              )
            : await dispatchOfficial(action, rest);
    if (result !== undefined)
        console.log(JSON.stringify(result, null, action === "stop" ? undefined : 2));
}

async function runMigration(command: "task-migration" | "archive-migration") {
    const { migrationRequest } = await import("../extensions/migration-requests.js");
    const [action, confirm, extra] = process.argv.slice(3);
    const path = `/api/${command}/${action}`;
    const migration = migrationRequest(path);
    if (
        !migration ||
        extra ||
        (migration.method === "GET" ? confirm : !/^[\da-f]{64}$/.test(confirm ?? ""))
    )
        throw new Error(
            `用法：codex-enhancer ${command} preview 或 ${command} ${
                command === "archive-migration" ? "apply|rollback" : "apply"
            } <迁移确认值>`,
        );
    const { connectBoard } = await import("../compat/client.js");
    const board = await connectBoard(stateDir);
    const result = await board.request(path, migration.method === "GET" ? undefined : { confirm });
    console.log(JSON.stringify(result, null, 2));
}

function switchCopyRelease(candidate?: string) {
    const release = selectRelease(candidate || null);
    console.log(`board release: ${release.version}`);
    console.log("Restart the Enhancer copy to load this release.");
}

const commands: Record<string, () => void | Promise<void>> = {
    detect: () => console.log(formatDetection(detect(findSystemApp().appDir))),
    async install() {
        const options = process.argv.slice(3);
        if (options.length === 0) return runOfficial(["install-launcher"]);
        if (options.length !== 1 || options[0] !== "--copy")
            throw new Error("用法：codex-enhancer install [--copy | --in-place]");
        const result = install();
        console.log(`action: ${result.action}`);
        console.log(`test copy: ${result.state.target.path}`);
        console.log(`codex version: ${result.state.app.codexVersion}`);
        console.log(`runtime: ${result.state.app.runtimeType}`);
        console.log(`entry: ${result.state.app.entry}`);
        console.log(`original sha256: ${result.state.files.archive.originalSha256}`);
        console.log(`patched sha256: ${result.state.files.archive.patchedSha256}`);
    },
    uninstall() {
        const result = restore();
        console.log("action: removed");
        console.log(`archive sha256: ${result.archiveHash}`);
    },
    status() {
        console.log(formatStatus(status()));
        const release = activeRelease();
        if (release) console.log(`board release: ${release.version}`);
    },
    async launch() {
        const pid = await launchAndConfirm(process.argv.slice(3));
        console.log(`pid: ${pid}`);
    },
    official: () => runOfficial(process.argv.slice(3)),
    "task-migration": () => runMigration("task-migration"),
    "archive-migration": () => runMigration("archive-migration"),
    update() {
        const candidate = process.argv[3];
        if (!candidate) throw new Error("provide an extracted board package directory");
        switchCopyRelease(candidate);
    },
    rollback: () => switchCopyRelease(),
    package() {
        const [version, directory, target] = process.argv.slice(3);
        if (!version || !directory) throw new Error("provide a version and output directory");
        const platform = target
            ? releasePlatforms.find((value) => value === target)
            : releasePlatform();
        if (!platform) throw new Error(`unsupported package target ${target}`);
        console.log(JSON.stringify(packageRelease(version, directory, platform)));
    },
};

async function main() {
    const route = command && inPlaceRoutes.get(command);
    if (route && (route[0] === 3 || process.argv[3] === "--in-place")) return runInPlace(route);
    if (command && Object.hasOwn(commands, command)) return commands[command]?.();
    console.log(
        `Usage: codex-enhancer detect|install [--copy | --in-place]|uninstall [--in-place]|purge-in-place-data|status [--in-place]|launch|official <${officialUsage}>|update [--in-place] <directory>|rollback [--in-place]|package <version> <output> [platform]`,
    );
    console.log(
        "       codex-enhancer archive-migration preview | archive-migration apply|rollback <token>",
    );
    process.exitCode = command ? 1 : 0;
}

void main().catch(reportCliFailure);
