import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readlinkSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { requireCompatibleRpm } from "../in-place/target.js";
import {
    officialBinary as binary,
    officialLauncher as launcher,
    officialApp,
} from "../official-rpm.js";
import { logs } from "../paths.js";
import { allowErrno } from "../system-files.js";
import {
    findCodexPage,
    type OfficialLaunch,
    officialPort,
    pollOfficial,
    stopProcess,
} from "./launch.js";
import { linuxDesktopProcesses, ownsLinuxLaunch } from "./linux-process.js";

export const linuxEnhancedId = "codex-enhancer";
export const linuxStockId = "chatgpt";
const requiresExit = "请先完全退出当前 Codex，再从所需的入口打开。";

export function linuxDataDir(): string {
    const explicit = process.env.CODEX_ELECTRON_USER_DATA_PATH;
    if (explicit && isAbsolute(explicit)) return explicit;
    const { XDG_CONFIG_HOME: config } = process.env;
    return join(config && isAbsolute(config) ? config : join(homedir(), ".config"), "Codex");
}

function startLinux(args: readonly string[], enhanced: boolean) {
    mkdirSync(logs, { recursive: true, mode: 0o700 });
    const log = openSync(join(logs, "official.log"), "a", 0o600);
    const desktop = `${enhanced ? linuxEnhancedId : linuxStockId}.desktop`;
    try {
        const child = spawn(launcher, args, {
            cwd: homedir(),
            env: { ...process.env, CHROME_DESKTOP: desktop },
            detached: true,
            stdio: ["ignore", log, log],
        });
        child.unref();
        return child;
    } finally {
        closeSync(log);
    }
}

function instanceLock(dataDir: string, pid: number): boolean {
    return (
        allowErrno(() => readlinkSync(join(dataDir, "SingletonLock")), "ENOENT")?.value?.endsWith(
            `-${pid}`,
        ) === true
    );
}

export async function launchLinux(
    enhanced: boolean,
    previous: OfficialLaunch | null,
    urls: readonly string[] = [],
) {
    const [running, ...others] = linuxDesktopProcesses(binary);
    const dataDir = linuxDataDir();
    if (!running) {
        if (enhanced) requireCompatibleRpm();
        return waitForInstance(startLinux(launchArgs(enhanced, urls), enhanced), dataDir, enhanced);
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
    if (previous?.pid === pid && (await findCodexPage(officialPort(previous)))) return previous;
    throw new Error(requiresExit);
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
            "--remote-debugging-port=0",
            "--remote-debugging-address=127.0.0.1",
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

async function waitForInstance(
    child: ReturnType<typeof startLinux>,
    dataDir: string,
    enhanced: boolean,
) {
    let error: Error | undefined;
    child.once("error", (failure) => {
        error = failure;
    });
    let owned: OfficialLaunch | undefined;
    try {
        const launch = await pollOfficial(20000, async () => {
            if (error) throw error;
            if (child.exitCode !== null || child.signalCode !== null) throw new Error(requiresExit);
            const running = linuxDesktopProcesses(binary).find((item) => item.group === child.pid);
            if (!running) return;
            owned = {
                appDir: officialApp,
                binary,
                dataDir,
                pid: running.pid,
                created: running.created,
                group: running.group,
                startedAt: new Date().toISOString(),
            };
            if (!instanceLock(dataDir, running.pid)) return;
            if (enhanced && !(await findCodexPage(officialPort(owned)))) return;
            return owned;
        });
        if (launch) return launch;
        throw new Error(`Codex 未能完成启动，请查看 ${join(logs, "official.log")}。`);
    } catch (failure) {
        if (enhanced && owned) {
            const launch = owned;
            await stopProcess(launch.pid, () => ownsLinuxLaunch(launch));
        }
        throw failure;
    }
}
