import { execFileSync, spawn } from "node:child_process";
import {
    closeSync,
    constants,
    existsSync,
    fstatSync,
    lstatSync,
    mkdirSync,
    openSync,
    readFileSync,
    realpathSync,
    rmSync,
} from "node:fs";
import { homedir } from "node:os";
import * as path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { findSystemApp, matchingMacPids } from "../detect.js";
import { bundlePlist } from "../mac/plist.js";
import { logs, stateDir } from "../paths.js";
import { atomicWrite, withFileDescriptor } from "../system-files.js";
import { linuxDataDir } from "./linux-host.js";
import { linuxConnectionOwner, linuxOwnsPort, ownsLinuxLaunch } from "./linux-process.js";
import { macDataDir, ownsMacLaunch } from "./mac-host.js";
import { macSocketOwner } from "./mac-process.js";
import {
    locateWindows,
    startWindows,
    windowsDebugInstance,
    windowsHostOwner,
    windowsRunningMessage,
    windowsSnapshot,
} from "./windows.js";

export interface OfficialLaunch {
    appDir: string;
    binary: string;
    pid: number;
    dataDir: string;
    startedAt: string;
    created?: string;
    build?: string;
    group?: number;
}

const directory = path.join(stateDir, "official");
const logPath = path.join(logs, "official.log");
const targetUrl = "app://-/index.html";

function optionalRead<Value>(read: () => Value | null): Value | null {
    try {
        return read();
    } catch {
        return null;
    }
}

function controlFile(file: string, startedAt?: string) {
    const seen = lstatSync(file);
    if (!seen.isFile() || seen.nlink !== 1 || seen.size > 16_384)
        throw new Error("控制文件类型异常");
    if (process.platform !== "win32" && (seen.uid !== process.getuid?.() || seen.mode & 0o022))
        throw new Error("控制文件权限异常");
    if (startedAt !== undefined && !(seen.mtimeMs >= Date.parse(startedAt)))
        throw new Error("调试端口记录已过期");
    const flags =
        process.platform === "win32"
            ? constants.O_RDONLY
            : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
    return withFileDescriptor(file, flags, (fd) => {
        const opened = fstatSync(fd);
        if (opened.dev !== seen.dev || opened.ino !== seen.ino || opened.ctimeMs !== seen.ctimeMs)
            throw new Error("控制文件已替换");
        return readFileSync(fd, "utf8");
    });
}

export function officialReceipt<Value extends { pid: number; startedAt: string }>(
    name: string,
    valid: (value: Partial<Value>) => boolean,
) {
    const file = path.join(directory, name);
    const parse = (read: () => string) =>
        optionalRead(() => {
            const value = JSON.parse(read()) as Partial<Value> | null;
            if (
                typeof value?.pid !== "number" ||
                !Number.isSafeInteger(value.pid) ||
                value.pid <= 0 ||
                typeof value.startedAt !== "string" ||
                !valid(value)
            )
                return null;
            return value as Value;
        });
    return {
        parse: (text: string) => parse(() => text),
        read: (from = directory) => parse(() => controlFile(path.join(from, name))),
        write(value: Value) {
            atomicWrite(file, value);
        },
        clear: () => rmSync(file, { force: true }),
    };
}

export async function pollOfficial<Value>(
    timeoutMs: number,
    probe: () => Value | undefined | Promise<Value | undefined>,
): Promise<Value | undefined> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const value = await probe();
        if (value !== undefined) return value;
        await delay(250);
    }
    return undefined;
}

export function defaultDataDir(): string {
    if (process.platform === "win32") {
        const { APPDATA: appData } = process.env;
        if (!appData) throw new Error("找不到当前 Windows 用户的 APPDATA 目录");
        return path.join(appData, "Codex", "web", "chatgpt-desktop");
    }
    return process.platform === "linux" ? linuxDataDir() : macDataDir();
}

export function parsePort(value: string): number | null {
    const match = /^([1-9]\d{0,4})(?:\r?\n\/devtools\/browser\/[a-zA-Z0-9_-]+)?(?:\r?\n)?$/.exec(
        value,
    );
    const port = Number(match?.[1]);
    return port < 65536 ? port : null;
}

export function readPort(dataDir: string, startedAt?: string): number | null {
    return optionalRead(() =>
        parsePort(controlFile(path.join(dataDir, "DevToolsActivePort"), startedAt)),
    );
}

const launchReceipt = officialReceipt<OfficialLaunch>(
    "launch.json",
    ({ appDir, binary, dataDir, created, build, group }) =>
        [appDir, binary, dataDir].every((value) => typeof value === "string") &&
        (group === undefined ||
            (typeof group === "number" && Number.isSafeInteger(group) && group > 0)) &&
        (build === undefined || typeof build === "string") &&
        (created === undefined || typeof created === "string"),
);
export const { parse: parseLaunch, read: readLaunch } = launchReceipt;
const { write: writeLaunch } = launchReceipt;

export function isRunning(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

export async function targets(port: number, timeoutMs = 1200): Promise<unknown[]> {
    if (!Number.isInteger(port) || port < 1 || port > 65535) return [];
    try {
        const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
            signal: AbortSignal.timeout(timeoutMs),
            redirect: "error",
        });
        if (!response.ok || response.redirected || !response.body) return [];
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let bytes = 0;
        for (;;) {
            const next = await reader.read();
            if (next.done) break;
            bytes += next.value.length;
            if (bytes > 1024 * 1024) {
                await reader.cancel();
                return [];
            }
            chunks.push(next.value);
        }
        const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        return Array.isArray(value) ? value : [];
    } catch {
        return [];
    }
}

interface DebugTarget {
    type?: unknown;
    id?: unknown;
    url?: unknown;
    webSocketDebuggerUrl?: unknown;
}

export function codexPage(
    value: unknown,
): { id: string; url: string; webSocketDebuggerUrl: string } | null {
    if (typeof value !== "object" || value === null) return null;
    const page = value as DebugTarget;
    if (page.type !== "page") return null;
    if (typeof page.id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(page.id)) return null;
    if (typeof page.url !== "string" || page.url.split(/[?#]/, 1)[0] !== targetUrl) return null;
    if (typeof page.webSocketDebuggerUrl !== "string") return null;
    return {
        id: page.id,
        url: page.url,
        webSocketDebuggerUrl: page.webSocketDebuggerUrl,
    };
}

export async function findCodexPages(port: number | null) {
    const pages: NonNullable<ReturnType<typeof codexPage>>[] = [];
    if (port === null) return pages;
    for (const value of await targets(port)) {
        const page = codexPage(value);
        if (!page) continue;
        if (page.webSocketDebuggerUrl !== `ws://127.0.0.1:${port}/devtools/page/${page.id}`)
            continue;
        if (pages.some(({ id }) => id === page.id)) return [];
        pages.push(page);
    }
    return pages;
}

export async function findCodexPage(port: number | null) {
    return (await findCodexPages(port))[0] ?? null;
}

export function bundleBinary(appDir: string): string {
    const plistPath = bundlePlist(appDir);
    const executable = existsSync(plistPath)
        ? /<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/.exec(
              readFileSync(plistPath, "utf8"),
          )?.[1]
        : undefined;
    return path.join(appDir, "Contents", "MacOS", executable ?? path.basename(appDir, ".app"));
}

interface LaunchOptions {
    appDir?: string;
    dataDir?: string;
    extraArgs?: readonly string[];
    timeoutMs?: number;
}

export function validateWindowsOptions(options: LaunchOptions): void {
    if (options.appDir || options.dataDir || options.extraArgs?.length)
        throw new Error("Windows 官方启动器使用当前用户的官方 Codex 与默认配置目录");
}

function eligible(launch: OfficialLaunch) {
    return Boolean(
        launch.created &&
            launch.build &&
            Number.isSafeInteger(launch.pid) &&
            launch.pid > 0 &&
            Number.isFinite(Date.parse(launch.startedAt)) &&
            launch.dataDir === defaultDataDir() &&
            realpathSync.native(launch.dataDir) === launch.dataDir &&
            isRunning(launch.pid),
    );
}

function ownsHost(launch: OfficialLaunch, port?: number, connected = false, clientPort?: number) {
    if (process.platform === "win32") return windowsHostOwner(launch, port, connected, clientPort);
    if (process.platform === "darwin") {
        if (!ownsMacLaunch(launch)) return false;
        return port === undefined || macSocketOwner(launch.pid, port, connected, clientPort);
    }
    if (process.platform !== "linux" || !ownsLinuxLaunch(launch)) return false;
    if (port === undefined) return true;
    return (
        linuxOwnsPort(port, launch.pid) &&
        (!connected || linuxConnectionOwner(launch.pid, port, clientPort))
    );
}

export function ownsOfficialLaunch(launch: OfficialLaunch): boolean {
    return optionalRead(() => eligible(launch) && ownsHost(launch)) === true;
}

function verifiedPort(launch: OfficialLaunch, expected?: number, clientPort?: number) {
    return optionalRead(() => {
        if (!eligible(launch)) return null;
        const port = readPort(launch.dataDir, launch.startedAt);
        if (port === null || (expected !== undefined && port !== expected)) return null;
        if (!ownsHost(launch, port, expected !== undefined, clientPort)) return null;
        return readPort(launch.dataDir, launch.startedAt) === port ? port : null;
    });
}

export function officialPort(launch: OfficialLaunch): number | null {
    return verifiedPort(launch);
}

export function ownsOfficialConnection(
    launch: OfficialLaunch,
    port: number,
    clientPort?: number,
): boolean {
    return (
        Number.isInteger(port) &&
        port > 0 &&
        port < 65536 &&
        verifiedPort(launch, port, clientPort) === port
    );
}

async function ownedWindow(launch: OfficialLaunch, port: number | null): Promise<boolean> {
    return port !== null && (await findCodexPage(port)) !== null && officialPort(launch) === port;
}

async function windowsLaunch(options: LaunchOptions): Promise<OfficialLaunch> {
    validateWindowsOptions(options);
    const { appDir, binary, alias } = locateWindows();
    const dataDir = defaultDataDir();
    const previous = readLaunch();
    if (previous?.created && previous.binary === binary && previous.dataDir === dataDir) {
        if (await ownedWindow(previous, officialPort(previous))) return previous;
    }
    const pid = startWindows(alias);
    return finishWindowsLaunch({ appDir, binary, pid, dataDir }, options.timeoutMs ?? 30000);
}

async function finishWindowsLaunch(
    identity: Pick<OfficialLaunch, "appDir" | "binary" | "pid" | "dataDir">,
    timeoutMs: number,
): Promise<OfficialLaunch> {
    const ready = await pollOfficial(timeoutMs, async () => {
        if (!isRunning(identity.pid)) return null;
        const port = readPort(identity.dataDir);
        if (port === null) return;
        const instance = windowsDebugInstance(windowsSnapshot(port), identity);
        if (!instance) return;
        const launch = {
            ...identity,
            created: instance.created,
            startedAt: new Date().toISOString(),
        };
        if (!(await ownedWindow(launch, port))) return;
        writeLaunch(launch);
        return launch;
    });
    if (ready) return ready;
    throw new Error(`未能确认本次启动的 Codex 独占回环调试端口。${windowsRunningMessage}`);
}

function locateLaunch(options: LaunchOptions): { appDir: string; binary: string; dataDir: string } {
    const system = options.appDir ? null : findSystemApp();
    const locatedApp = options.appDir ?? system?.appDir;
    if (!locatedApp) throw new Error("找不到官方 Codex 应用");
    const appDir = path.resolve(locatedApp);
    const binary = path.resolve(bundleBinary(appDir));
    if (!existsSync(binary)) throw new Error(`官方 Codex 启动文件不存在：${binary}`);
    const dataDir = path.resolve(options.dataDir ?? defaultDataDir());
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    return { appDir, binary, dataDir };
}

async function reusableLaunch(
    appDir: string,
    binary: string,
    dataDir: string,
): Promise<OfficialLaunch | null> {
    const previous = readLaunch();
    if (
        previous &&
        isRunning(previous.pid) &&
        path.resolve(previous.appDir) === appDir &&
        path.resolve(previous.dataDir) === dataDir &&
        (await findCodexPage(readPort(previous.dataDir)))
    )
        return previous;
    const processes = execFileSync("/bin/ps", ["-axo", "pid=,comm="], { encoding: "utf8" });
    if (matchingMacPids(processes, (program) => program === binary).length > 0)
        throw new Error("Codex 已在运行但没有调试端口，请先完全退出 Codex 再启动");
    return null;
}

function startCodex(binary: string, extraArgs: readonly string[]): number {
    mkdirSync(logs, { recursive: true, mode: 0o700 });
    const logFd = openSync(logPath, "a", 0o600);
    const child = spawn(
        binary,
        ["--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1", ...extraArgs],
        {
            cwd: homedir(),
            env: process.env,
            detached: true,
            stdio: ["ignore", logFd, logFd],
        },
    );
    child.unref();
    closeSync(logFd);
    if (child.pid === undefined) throw new Error("无法启动 Codex");
    return child.pid;
}

export async function launchOfficial(options: LaunchOptions): Promise<OfficialLaunch> {
    if (process.platform === "linux") {
        const { launchLinux } = await import("./linux-launch.js");
        const launch = await launchLinux(true, readLaunch());
        if (!launch) throw new Error("Codex 增强版没有启动");
        writeLaunch(launch);
        return launch;
    }
    if (process.platform === "win32") return windowsLaunch(options);
    const { appDir, binary, dataDir } = locateLaunch(options);
    const previous = await reusableLaunch(appDir, binary, dataDir);
    if (previous) return previous;
    const pid = startCodex(binary, options.extraArgs ?? []);
    const ready = await pollOfficial(options.timeoutMs ?? 25000, async () => {
        if (await findCodexPage(readPort(dataDir))) return true;
        return isRunning(pid) ? undefined : false;
    });
    if (!ready) {
        throw new Error(`Codex 未在限定时间内提供看板入口，请查看日志：${logPath}`);
    }
    const launch = { appDir, binary, pid, dataDir, startedAt: new Date().toISOString() };
    writeLaunch(launch);
    return launch;
}

export async function probeOfficial(expectedPid?: number, receiptDirectory?: string) {
    const launch = readLaunch(receiptDirectory);
    if (!launch) return { launch, running: false, port: null, page: null, pages: [] };
    if (expectedPid !== undefined && launch.pid !== expectedPid)
        throw new Error("看板服务对应的官方 Codex 启动实例已变更");
    const port = officialPort(launch);
    if (port === null)
        return { launch, running: ownsOfficialLaunch(launch), port, page: null, pages: [] };
    const pages = await findCodexPages(port);
    if (officialPort(launch) !== port)
        return { launch, running: false, port: null, page: null, pages: [] };
    return { launch, running: true, port, page: pages[0] ?? null, pages };
}

export async function officialStatus() {
    const { launch, running, port, page } = await probeOfficial();
    return { launch, running, port, target: page !== null };
}

export async function stopOfficial(): Promise<boolean> {
    return false;
}

export async function stopProcess(pid: number, ownsProcess = () => isRunning(pid)): Promise<void> {
    if (!ownsProcess()) return;
    process.kill(pid, "SIGTERM");
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && isRunning(pid)) await delay(200);
    if (ownsProcess()) process.kill(pid, "SIGKILL");
}
