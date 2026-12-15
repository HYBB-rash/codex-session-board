#!/usr/bin/env node

import { once } from "node:events";
import { resolve } from "node:path";
import { desktopWorldSource } from "../extensions/desktop/world-source.js";
import {
    acknowledgeLocalDebug,
    exclusiveControl,
    requireIsolatedState,
    requireTrustedDevice,
} from "../installer/official/control.js";
import { launchOfficial, officialStatus, readLaunch } from "../installer/official/launch.js";
import { safeFault } from "../installer/official/proof.js";
import { boardTrace, childTrace } from "../installer/official/trace.js";
import { windowStateDir } from "../installer/paths.js";
import { releasePlatform, releasePlatforms } from "../installer/release/manifest.js";
import { packageRelease } from "../installer/release/package.js";
import { reportCliFailure } from "./report-cli-failure.js";

const command = process.argv[2];

async function officialCheck(): Promise<object> {
    requireTrustedDevice();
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
    requireTrustedDevice();
    if (args.length) throw new Error("official probe 不接受额外参数");
    const receiptDirectory =
        process.platform === "linux"
            ? resolve(
                  (await import("../installer/official/linux-install.js")).linuxOfficialRoot,
                  "state/window-v2/official",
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

async function officialHost() {
    if (process.platform === "darwin")
        return (await import("../installer/official/mac-host.js")).locateMac();
    if (process.platform === "win32")
        return (await import("../installer/official/windows.js")).locateWindows();
    if (process.platform !== "linux" || process.arch !== "x64")
        throw new Error("当前平台不支持增强");
    const { linuxBuild, linuxDataDir } = await import("../installer/official/linux-host.js");
    const { officialApp, officialBinary } = await import("../installer/official-rpm.js");
    return {
        appDir: officialApp,
        binary: officialBinary,
        build: linuxBuild(),
        dataDir: linuxDataDir(),
    };
}

const officialBoard = () => import("../installer/official/board.js");
const officialRoutes: Record<string, (args: readonly string[]) => unknown> = {
    async start() {
        const trace = boardTrace("launcher");
        let phase = "launch-preflight";
        trace.event(phase);
        try {
            requireTrustedDevice();
            return await exclusiveControl("start", async () => {
                requireIsolatedState(windowStateDir);
                const previous = readLaunch();
                phase = "host-launch";
                trace.event(phase);
                const launch = await launchOfficial({});
                phase = "controller-start";
                const { startOfficialBoard } = await officialBoard();
                const service = await startOfficialBoard(launch.pid, trace);
                if (
                    process.platform === "linux" &&
                    previous?.pid === launch.pid &&
                    previous.created === launch.created
                ) {
                    await (await import("../installer/official/linux-launch.js")).focusLinux(
                        launch.pid,
                    );
                }
                return { launch, service };
            });
        } catch (error) {
            trace.event("launch-failed", { phase, error: safeFault(error) });
            throw error;
        }
    },
    "trust-local": () => acknowledgeLocalDebug(true),
    "untrust-local": () => acknowledgeLocalDebug(false),
    async "install-launcher"() {
        await officialHost();
        const { installLauncher } = await import("../installer/official/launcher.js");
        return exclusiveControl("installation", async () => installLauncher());
    },
    async "update-launcher"() {
        if (process.platform !== "win32") throw new Error("此操作仅适用于 Windows 快捷方式。");
        await officialHost();
        const { windowsShortcut } = await import("../installer/official/windows-shortcut.js");
        return exclusiveControl("installation", async () => windowsShortcut("update"));
    },
    async "uninstall-launcher"() {
        if (process.platform !== "win32") throw new Error("请仅移除已核实属于自己的增强入口。");
        const { windowsShortcut } = await import("../installer/official/windows-shortcut.js");
        return exclusiveControl("installation", async () => windowsShortcut("uninstall"));
    },
    async status() {
        const { boardStatus } = await officialBoard();
        return { app: await officialStatus(), board: await boardStatus() };
    },
    async stop() {
        const board = await (await officialBoard()).stopOfficialBoard();
        return {
            stopped: { board, app: false },
            notice: "如需关闭调试端口，请从官方窗口完全退出应用。",
        };
    },
    check: officialCheck,
    probe: officialCloudProbe,
};
const officialUsage = Object.keys(officialRoutes).join("|");

function dispatchOfficial(action: string, args: readonly string[]) {
    const run = Object.hasOwn(officialRoutes, action) && officialRoutes[action];
    if (!run || args.length) throw new Error(`用法：codex-enhancer official ${officialUsage}`);
    return run(args);
}

async function serveFromLauncher(rest: readonly string[]) {
    const trace = childTrace();
    let phase = "ipc";
    trace.event("child-entry");
    const disconnected = () => trace.stop("parent-disconnected", { phase });
    try {
        if (rest.length || !process.connected || !process.send)
            throw new Error("控制器仅由启动器创建");
        process.once("disconnect", disconnected);
        phase = "trust";
        requireTrustedDevice();
        phase = "handoff-wait";
        trace.event(phase);
        const [expected] = await once(process, "message", { signal: AbortSignal.timeout(5000) });
        phase = "handoff-receipt";
        if (!process.connected) disconnected();
        if (
            typeof expected !== "string" ||
            !process.connected ||
            expected !== JSON.stringify(readLaunch())
        ) {
            trace.stop("launch-receipt", { phase });
            throw new Error("启动器交接的实例已失效");
        }
        trace.event("handoff-received");
        phase = "controller-lock";
        return await exclusiveControl("controller", async () => {
            phase = "controller-load";
            const board = await officialBoard();
            process.removeListener("disconnect", disconnected);
            phase = "controller";
            await board.serveOfficialBoard(expected, trace);
        });
    } catch (error) {
        if (phase !== "controller") {
            trace.stop("handoff-failed", { phase, error: safeFault(error) });
            trace.failure(phase, error);
        }
        throw error;
    } finally {
        process.removeListener("disconnect", disconnected);
    }
}

async function runOfficial(args: readonly string[]): Promise<void> {
    const [action = "status", ...rest] = args;
    if (action === "serve") return serveFromLauncher(rest);
    if (process.platform === "linux" && action === "desktop") {
        const [mode, ...links] = rest;
        if (mode !== "start" || links.length) throw new Error("无效的桌面入口");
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
    const board = await connectBoard(windowStateDir);
    const result = await board.request(path, migration.method === "GET" ? undefined : { confirm });
    console.log(JSON.stringify(result, null, 2));
}

const commands: Record<string, () => void | Promise<void>> = {
    async detect() {
        console.log(JSON.stringify(await officialHost()));
    },
    install: () => runOfficial(["install-launcher", ...process.argv.slice(3)]),
    start: () => runOfficial(["start", ...process.argv.slice(3)]),
    launch: () => runOfficial(["start", ...process.argv.slice(3)]),
    status: () => runOfficial(["status", ...process.argv.slice(3)]),
    stop: () => runOfficial(["stop", ...process.argv.slice(3)]),
    official: () => runOfficial(process.argv.slice(3)),
    "task-migration": () => runMigration("task-migration"),
    "archive-migration": () => runMigration("archive-migration"),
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
    if (
        process.argv
            .slice(2)
            .some((arg) =>
                ["--copy", "--in-place", "in-place-check", "purge-in-place-data"].includes(arg),
            ) ||
        ["uninstall", "update", "rollback"].includes(command ?? "")
    )
        throw new Error(
            "旧安装命令已停用。请保留数据并使用独立恢复工具核对旧安装。Linux 增强入口使用 official 子命令。",
        );
    if (command && Object.hasOwn(commands, command)) return commands[command]?.();
    console.log(
        `Usage: codex-enhancer detect|install|start|status|stop|official <${officialUsage}>|package <version> <output> [platform]`,
    );
    console.log(
        "       codex-enhancer archive-migration preview | archive-migration apply|rollback <token>",
    );
    process.exitCode = command ? 1 : 0;
}

void main().catch(reportCliFailure);
