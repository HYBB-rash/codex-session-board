import { spawn } from "node:child_process";
import {
    closeSync,
    constants,
    fstatSync,
    lstatSync,
    mkdirSync,
    openSync,
    readFileSync,
    realpathSync,
    rmSync,
} from "node:fs";
import { userInfo } from "node:os";
import * as path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { logs, windowStateDir } from "../paths.js";
import { atomicWrite, withFileDescriptor } from "../system-files.js";
import {
    checkDebugProfile,
    debugArguments,
    discloseLocalDebug,
    environmentProxyEnabled,
    officialEnvironment,
} from "./host-integrity.js";
import { linuxDataDir } from "./linux-host.js";
import { linuxConnectionOwner, linuxOwnsPort, ownsLinuxLaunch } from "./linux-process.js";
import { locateMac, macDataDir, ownsMacLaunch } from "./mac-host.js";
import { observeDiscovery } from "./mac-network.js";
import {
    macCreated,
    macHasDesktop,
    macSocketOwner,
    requireMacNetworkEvidence,
} from "./mac-process.js";
import {
    type PortCheck,
    type PortFault,
    type ProbeStage,
    type ReportRejection,
    safeFault,
} from "./proof.js";
import { locateWindows, startWindows, windowsHostOwner, windowsRunningMessage } from "./windows.js";
import { windowsProfile } from "./windows-host.js";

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

const directory = path.join(windowStateDir, "official");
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
        return path.join(appData, windowsProfile);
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

type DiscoveryError = (reason: string) => void;
const windowsReads = new Set<Promise<unknown[]>>();

export async function afterTargetReads<T>(check: () => T): Promise<T> {
    while (windowsReads.size) await Promise.allSettled(windowsReads);
    return check();
}

export function targets(port: number, timeoutMs = 1200, report?: DiscoveryError) {
    const read = readTargets(port, timeoutMs, report);
    if (process.platform !== "win32") return read;
    windowsReads.add(read);
    return read.finally(() => windowsReads.delete(read));
}

async function readTargets(
    port: number,
    timeoutMs: number,
    report?: DiscoveryError,
): Promise<unknown[]> {
    function rejected(reason: string) {
        report?.(reason);
        return [];
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) return rejected("invalid-port");
    if (environmentProxyEnabled()) return rejected("proxy");
    const finish = process.platform === "darwin" ? observeDiscovery(port) : undefined;
    try {
        const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
            ...(process.platform === "darwin" ? { headers: { Connection: "close" } } : {}),
            signal: AbortSignal.timeout(timeoutMs),
            redirect: "error",
        });
        if (!response.ok || response.redirected || !response.body) return rejected("http-response");
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let bytes = 0;
        for (;;) {
            const next = await reader.read();
            if (next.done) break;
            bytes += next.value.length;
            if (bytes > 1024 * 1024) {
                await reader.cancel();
                return rejected("target-size");
            }
            chunks.push(next.value);
        }
        const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        return Array.isArray(value) ? value : rejected("target-list");
    } catch (error) {
        return rejected(safeFault(error));
    } finally {
        finish?.();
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

export async function findCodexPages(port: number | null, report?: DiscoveryError) {
    const pages: NonNullable<ReturnType<typeof codexPage>>[] = [];
    if (port === null) return pages;
    for (const value of await targets(port, undefined, report)) {
        const page = codexPage(value);
        if (!page) continue;
        if (page.webSocketDebuggerUrl !== `ws://127.0.0.1:${port}/devtools/page/${page.id}`)
            continue;
        if (pages.some(({ id }) => id === page.id)) {
            report?.("duplicate-target");
            return [];
        }
        pages.push(page);
    }
    return pages;
}

export async function findCodexPage(port: number | null) {
    return (await findCodexPages(port))[0] ?? null;
}

interface LaunchOptions {
    preferLocalDaemon?: boolean;
    appDir?: string;
    dataDir?: string;
    extraArgs?: readonly string[];
    timeoutMs?: number;
}

export function validateWindowsOptions(options: LaunchOptions): void {
    if (options.appDir || options.dataDir || options.extraArgs?.length)
        throw new Error("增强启动器只使用当前用户的官方 Codex 与默认配置目录");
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

function ownsHost(
    launch: OfficialLaunch,
    port?: number,
    connected = false,
    clientPort?: number,
    report?: ReportRejection,
) {
    if (process.platform === "win32")
        return windowsHostOwner(launch, port, connected, clientPort, report);
    if (process.platform === "darwin") {
        if (!ownsMacLaunch(launch)) return false;
        if (port === undefined) return true;
        return (
            macSocketOwner(launch.pid, port, connected, clientPort, report, launch.build) &&
            ownsMacLaunch(launch)
        );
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

export function inspectPort(
    launch: OfficialLaunch,
    expected?: number,
    clientPort?: number,
): PortCheck {
    let stage: ProbeStage = "eligibility";
    try {
        if (!eligible(launch)) return { port: null, fault: { reason: "host-identity" } };
        stage = "port-file";
        const file = path.join(launch.dataDir, "DevToolsActivePort");
        const port = parsePort(controlFile(file, launch.startedAt));
        if (port === null) return { port: null, fault: { reason: "port-invalid" } };
        if (expected !== undefined && port !== expected)
            return { port: null, fault: { reason: "port-changed" } };
        stage = "owner";
        let fault: PortFault = { reason: "host-identity" };
        if (
            !ownsHost(launch, port, expected !== undefined, clientPort, (reason, detail) => {
                if (!detail) fault = { reason };
                else if (detail.source === "GetOwnerSid") fault = { reason, query: detail };
                else fault = { reason, peer: detail };
            })
        )
            return { port: null, fault };
        stage = "port-reread";
        if (parsePort(controlFile(file, launch.startedAt)) !== port)
            return { port: null, fault: { reason: "port-changed" } };
        return { port };
    } catch (error) {
        return failedCheck(stage, error);
    }
}

function failedCheck(stage: ProbeStage, error: unknown): PortCheck {
    const code = safeFault(error);
    if (stage === "port-file" || stage === "port-reread") {
        if (code === "ENOENT") return { port: null, fault: { reason: "port-missing" } };
        if (error instanceof Error && error.message === "调试端口记录已过期")
            return { port: null, fault: { reason: "port-stale" } };
    }
    if (stage === "owner" && code === "package")
        return { port: null, fault: { reason: "package-identity" } };
    return { port: null, fault: { reason: "probe-error", stage, error: code } };
}

export function officialPort(launch: OfficialLaunch): number | null {
    return inspectPort(launch).port;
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
        inspectPort(launch, port, clientPort).port === port
    );
}

async function ownedWindow(launch: OfficialLaunch, port: number | null): Promise<boolean> {
    return port !== null && (await findCodexPage(port)) !== null && officialPort(launch) === port;
}

async function windowsLaunch(options: LaunchOptions): Promise<OfficialLaunch> {
    const installation = locateWindows();
    checkDebugProfile(installation.dataDir);
    const { appDir, binary, dataDir, build } = installation;
    if (dataDir !== defaultDataDir()) throw new Error("当前用户的 Windows 配置目录与系统不一致。");
    const previous = readLaunch();
    if (previous && (await ownedWindow(previous, officialPort(previous)))) return previous;
    const startedAt = new Date().toISOString();
    discloseLocalDebug();
    const { pid, created } = startWindows(installation);
    const launch = { appDir, binary, dataDir, build, startedAt, pid, created };
    const ready = await pollOfficial(options.timeoutMs ?? 30000, async () => {
        if (!isRunning(pid)) return false;
        if (await ownedWindow(launch, officialPort(launch))) return true;
        return undefined;
    });
    if (!ready)
        throw new Error(`未能确认本次启动的 Codex 独占回环调试端口。${windowsRunningMessage}`);
    writeLaunch(launch);
    return launch;
}

function requireIdleMac() {
    if (macHasDesktop())
        throw new Error("Codex 已在运行但无法核实启动来源，请先完全退出 Codex 再启动。");
}

function startMac(binary: string) {
    requireIdleMac();
    discloseLocalDebug();
    const home = userInfo().homedir;
    mkdirSync(logs, { recursive: true, mode: 0o700 });
    const logFd = openSync(logPath, "a", 0o600);
    try {
        const child = spawn(binary, debugArguments, {
            cwd: home,
            env: { ...officialEnvironment(), HOME: home },
            detached: true,
            stdio: ["ignore", logFd, logFd],
        });
        child.unref();
        return child;
    } finally {
        closeSync(logFd);
    }
}

async function macLaunch(options: LaunchOptions): Promise<OfficialLaunch> {
    const host = locateMac();
    checkDebugProfile(host.dataDir);
    const previous = readLaunch();
    if (previous && (await ownedWindow(previous, officialPort(previous)))) return previous;
    requireIdleMac();
    await requireMacNetworkEvidence();
    const current = locateMac();
    if (
        current.build !== host.build ||
        current.binary !== host.binary ||
        current.dataDir !== host.dataDir
    )
        throw new Error("官方 Codex 在启动检查期间发生更新，请重新启动。");
    checkDebugProfile(current.dataDir);
    const startedAt = new Date().toISOString();
    const child = startMac(host.binary);
    let error: Error | undefined;
    child.once("error", (failure) => {
        error = failure;
    });
    const { pid } = child;
    if (!pid) throw new Error("无法启动 Codex");
    let created: string | null = null;
    const ready = await pollOfficial(options.timeoutMs ?? 25000, async () => {
        if (error) throw error;
        if (child.exitCode !== null || child.signalCode !== null || !isRunning(pid)) return null;
        created ??= optionalRead(() => macCreated(pid, host.binary));
        if (!created) return;
        const launch = { ...host, pid, created, startedAt };
        if (!(await ownedWindow(launch, officialPort(launch)))) return;
        return launch;
    });
    if (!ready) throw new Error(`无法核实本次启动的官方 Codex 与调试端口，请查看日志：${logPath}`);
    writeLaunch(ready);
    return ready;
}

export async function launchOfficial(options: LaunchOptions): Promise<OfficialLaunch> {
    validateWindowsOptions(options);
    if (process.platform === "linux") {
        const { launchLinux } = await import("./linux-launch.js");
        const launch = await launchLinux(true, readLaunch(), [], options.preferLocalDaemon);
        if (!launch) throw new Error("Codex 增强版没有启动");
        writeLaunch(launch);
        return launch;
    }
    if (process.platform === "win32") return windowsLaunch(options);
    if (process.platform === "darwin") return macLaunch(options);
    throw new Error("当前系统不支持 Codex 增强版启动器。");
}

export async function probeOfficial(
    expectedPid?: number,
    receiptDirectory?: string,
    reject?: (fault: PortFault | { reason: "launch-receipt" }) => void,
) {
    const launch = readLaunch(receiptDirectory);
    if (!launch) return { launch, running: false, port: null, page: null, pages: [] };
    const receipt = JSON.stringify(launch);
    const checkCurrent = <T>(check: (host: OfficialLaunch) => T) =>
        afterTargetReads(() => {
            if (
                (expectedPid !== undefined && launch.pid !== expectedPid) ||
                JSON.stringify(readLaunch(receiptDirectory)) !== receipt
            ) {
                reject?.({ reason: "launch-receipt" });
                throw new Error("看板服务对应的官方 Codex 启动实例已变更");
            }
            return check(launch);
        });
    const { port, fault } = await checkCurrent(inspectPort);
    if (port === null) {
        reject?.(fault);
        const running = await checkCurrent(ownsOfficialLaunch);
        return { launch, running, port, page: null, pages: [] };
    }
    const pages = await findCodexPages(port);
    const next = await checkCurrent(inspectPort);
    if (next.port !== port) {
        reject?.(next.fault ?? { reason: "port-changed" });
        return { launch, running: false, port: null, page: null, pages: [] };
    }
    return { launch, running: true, port, page: pages[0] ?? null, pages };
}

export async function officialStatus() {
    const { launch, running, port, page } = await probeOfficial();
    return { launch, running, port, target: page !== null };
}

export async function stopOfficial(): Promise<boolean> {
    return false;
}
