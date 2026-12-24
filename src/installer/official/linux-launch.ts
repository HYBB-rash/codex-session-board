import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
    officialBinary as binary,
    officialLauncher as launcher,
    officialApp,
} from "../official-rpm.js";
import { logs } from "../paths.js";
import {
    checkDebugProfile,
    debugArguments,
    discloseLocalDebug,
    officialEnvironment,
} from "./host-integrity.js";
import { findCodexPage, type OfficialLaunch, officialPort, pollOfficial } from "./launch.js";
import { daemonEnvironment } from "./linux-daemon.js";
import {
    instanceLock,
    linuxBuild,
    linuxCreated,
    linuxDataDir,
    linuxEnhancedId,
} from "./linux-host.js";
import { linuxDesktopProcesses } from "./linux-process.js";

export { linuxDataDir, linuxEnhancedId };
export const linuxStockId = "chatgpt";
const requiresExit = "请先完全退出当前 Codex，再从所需的入口打开。";

const waylandImeArguments = [
    "--ozone-platform=wayland",
    "--enable-wayland-ime",
    "--wayland-text-input-version=3",
] as const;

function waylandSession() {
    const { XDG_SESSION_TYPE: sessionType, WAYLAND_DISPLAY: display } = process.env;
    return sessionType === "wayland" || Boolean(display);
}

function startLinux(args: readonly string[], enhanced: boolean, preferLocalDaemon = false) {
    mkdirSync(logs, { recursive: true, mode: 0o700 });
    const log = openSync(join(logs, "official.log"), "a", 0o600);
    const desktop = `${enhanced ? linuxEnhancedId : linuxStockId}.desktop`;
    const { PATH: systemPath } = process.env;
    try {
        const child = spawn(launcher, args, {
            cwd: homedir(),
            env: {
                ...officialEnvironment(),
                ...(enhanced && preferLocalDaemon && daemonEnvironment()),
                PATH: ["/usr/bin", "/bin", systemPath].filter(Boolean).join(":"),
                CHROME_DESKTOP: desktop,
            },
            detached: true,
            stdio: ["ignore", log, log],
        });
        child.unref();
        return child;
    } finally {
        closeSync(log);
    }
}

export async function launchLinux(
    enhanced: boolean,
    previous: OfficialLaunch | null,
    urls: readonly string[] = [],
    preferLocalDaemon = false,
) {
    const [running, ...others] = linuxDesktopProcesses(binary);
    const dataDir = linuxDataDir();
    if (!running) {
        const build = enhanced ? linuxBuild() : undefined;
        if (enhanced) {
            checkDebugProfile(dataDir);
            discloseLocalDebug();
        }
        const startedAt = new Date().toISOString();
        return waitForInstance(
            startLinux(launchArgs(enhanced, urls), enhanced, preferLocalDaemon),
            dataDir,
            startedAt,
            build,
        );
    }
    if (others.length || !instanceLock(dataDir, running.pid)) throw new Error(requiresExit);
    if (enhanced) return reuseEnhanced(previous, running.pid);
    if (
        !urls.length &&
        running.args.some(
            (arg) => arg.startsWith("--remote-debugging") || arg === `--class=${linuxEnhancedId}`,
        )
    )
        throw new Error(requiresExit);
    const child = startLinux(urls, false);
    await forwardToInstance(child);
    return null;
}

async function reuseEnhanced(previous: OfficialLaunch | null, pid: number) {
    if (previous?.pid === pid && (await ownedPage(previous))) return previous;
    throw new Error(requiresExit);
}

async function ownedPage(launch: OfficialLaunch) {
    const port = officialPort(launch);
    return port !== null && (await findCodexPage(port)) && officialPort(launch) === port;
}

export async function focusLinux(pid: number) {
    const { withOfficialAttachment } = await import("./attach.js");
    await withOfficialAttachment(pid, async ({ connection }) => {
        const result = await connection.call("Page.bringToFront");
        if (result.error) throw new Error(result.error.message ?? "无法聚焦 Codex 增强版");
    });
}

function launchArgs(enhanced: boolean, urls: readonly string[]): readonly string[] {
    if (enhanced)
        return [
            `--class=${linuxEnhancedId}`,
            ...(waylandSession() ? waylandImeArguments : []),
            ...debugArguments,
        ];
    return urls;
}

function forwardToInstance(child: ReturnType<typeof startLinux>): Promise<void> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            child.unref();
            reject(new Error(requiresExit));
        }, 5000);
        child.once("error", (error) => {
            clearTimeout(timer);
            reject(error);
        });
        child.once("exit", (code) => {
            clearTimeout(timer);
            if (code === 0) resolve();
            else reject(new Error(requiresExit));
        });
        child.ref();
        timer.unref();
    });
}

function launchedDesktop(child: ReturnType<typeof startLinux>) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(requiresExit);
    const candidates = linuxDesktopProcesses(binary);
    if (!candidates.length) return;
    const running = candidates.find(({ pid }) => pid === child.pid);
    if (!running || running.group !== child.pid) throw new Error(requiresExit);
    if (candidates.some((other) => other !== running && other.parent !== running.pid))
        throw new Error(requiresExit);
    return candidates.length === 1 ? running : undefined;
}

async function waitForInstance(
    child: ReturnType<typeof startLinux>,
    dataDir: string,
    startedAt: string,
    build: string | undefined,
) {
    let error: Error | undefined;
    child.once("error", (failure) => {
        error = failure;
    });
    const launch = await pollOfficial(20000, async () => {
        if (error) throw error;
        const running = launchedDesktop(child);
        if (!running || !instanceLock(dataDir, running.pid)) return;
        const owned: OfficialLaunch = {
            appDir: officialApp,
            binary,
            dataDir,
            pid: running.pid,
            created: linuxCreated(running.created),
            group: running.group,
            startedAt,
            ...(build ? { build } : {}),
        };
        if (build && !(await ownedPage(owned))) return;
        return owned;
    });
    if (launch) return launch;
    throw new Error(`Codex 未能完成启动，请查看 ${join(logs, "official.log")}。`);
}
