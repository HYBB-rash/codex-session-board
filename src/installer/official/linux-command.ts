import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { officialBinary } from "../official-rpm.js";
import { outputDir, root } from "../paths.js";
import { verifyRelease } from "../release/manifest.js";
import { releasePointer, selectRelease } from "../release/store.js";
import { launchOfficial, readLaunch, stopOfficial } from "./launch.js";
import {
    installLinuxLauncher,
    linuxOfficialRoot,
    uninstallLinuxLauncher,
} from "./linux-install.js";
import { focusLinux, launchLinux, linuxEnhancedId } from "./linux-launch.js";
import { linuxDesktopProcesses, ownsLinuxLaunch } from "./linux-process.js";

const directory = join(linuxOfficialRoot, "state");
const store = join(directory, "releases");
const locked = "--linux-launch-locked";
const cliPath = "dist/bin/codex-enhancer.js";
const installedRuntime = root === linuxOfficialRoot && dirname(outputDir) !== root;

function runChild(program: string, argv: string[]) {
    const result = spawnSync(program, argv, { stdio: "inherit" });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
}

function runLocked(action: string, args: readonly string[]) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    runChild("/usr/bin/flock", [
        "-o",
        "-w",
        "60",
        join(directory, "launcher.lock"),
        process.execPath,
        join(outputDir, "bin", "codex-enhancer.js"),
        "official",
        locked,
        action,
        ...args,
    ]);
}

function dispatch(action: string, args: readonly string[]) {
    const pointer = releasePointer(store);
    if (!pointer) throw new Error("请先运行 npm run install。");
    const release = join(store, pointer.current);
    verifyRelease(release, "linux-official", pointer.current);
    runChild(process.execPath, [join(release, cliPath), "official", locked, action, ...args]);
}

async function startEnhanced() {
    const previous = readLaunch();
    const launch = await launchOfficial({});
    const reused = previous?.pid === launch.pid && previous.created === launch.created;
    try {
        const { startOfficialBoard } = await import("./board.js");
        const service = await startOfficialBoard(launch.pid);
        if (reused) await focusLinux(launch.pid);
        return { launch, service };
    } catch (error) {
        if (!reused && ownsLinuxLaunch(launch)) await stopOfficial();
        throw error;
    }
}

function removeLauncher() {
    if (
        linuxDesktopProcesses(officialBinary).some(({ args }) =>
            args.includes(`--class=${linuxEnhancedId}`),
        )
    )
        throw new Error("请先完全退出 Codex 增强版。");
    uninstallLinuxLauncher();
}

function update(candidate: string | undefined) {
    if (!candidate) throw new Error("请提供已解压的新版看板目录。");
    const directory = resolve(candidate);
    verifyRelease(directory, "linux-official");
    return selectRelease(directory, store).version;
}

function rollback() {
    const previous = releasePointer(store)?.previous;
    if (previous) verifyRelease(join(store, previous), "linux-official", previous);
    return selectRelease(null, store).version;
}

const managementRoutes: Record<string, { count: number; run: (arg?: string) => unknown }> = {
    "install-launcher": { count: 0, run: () => installLinuxLauncher(dirname(outputDir)) },
    "uninstall-launcher": { count: 0, run: removeLauncher },
    update: { count: 1, run: update },
    rollback: { count: 0, run: rollback },
};

export async function linuxOfficialCommand(
    argv: readonly string[],
    common: (action: string, args: readonly string[]) => unknown,
): Promise<unknown> {
    if (process.arch !== "x64" || process.getuid?.() === 0)
        throw new Error("请在 Fedora x86_64 上以普通用户运行增强版。");
    const internal = argv[0] === locked;
    const [action = "status", ...args] = internal ? argv.slice(1) : argv;
    if (action === "serve" && installedRuntime && !args.length) return common(action, args);
    if (!internal) return runLocked(action, args);
    const management = Object.hasOwn(managementRoutes, action)
        ? managementRoutes[action]
        : undefined;
    if (management && args.length === management.count) return management.run(args[0]);
    if (action === "open-original") return openOriginal(args);
    if (args.length || management || action === "serve")
        throw new Error("Linux 增强版使用当前用户的 RPM 和默认资料目录，命令参数无效。");
    if (action === "probe") return common(action, args);
    if (!installedRuntime) return dispatch(action, args);
    if (action === "start") return startEnhanced();
    return common(action, args);
}

async function openOriginal(args: readonly string[]) {
    if (root !== linuxOfficialRoot) return dispatch("open-original", args);
    if (!args.every(isDesktopUrl)) throw new Error("未知的 ChatGPT 链接");
    await launchLinux(false, readLaunch(), args);
}

export function isDesktopUrl(value: string) {
    return /^(codex|codex-browser-sidebar|https?|file):/i.test(value) || value.startsWith("/");
}

export function runLinuxDesktopEntry(action: string, args: readonly string[]): void {
    const result = spawnSync(
        process.execPath,
        [join(outputDir, "bin", "codex-enhancer.js"), "official", action, ...args],
        { encoding: "utf8" },
    );
    if (result.error) throw result.error;
    if (result.status === 0) return;
    const message = result.stderr.trim() || "请先完全退出当前 Codex，再从所需的入口打开。";
    console.error(message);
    process.exitCode = 1;
    try {
        execFileSync("/usr/bin/notify-send", ["--app-name=Codex Enhancer", "Codex", message], {
            stdio: "ignore",
            timeout: 2000,
        });
    } catch {
        return;
    }
}
