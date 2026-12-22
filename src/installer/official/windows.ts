import { execFileSync } from "node:child_process";
import { release } from "node:os";
import * as path from "node:path";
import { type LoopbackPeer, ownsLoopbackConnection } from "./connection-owner.js";
import { debugArguments, officialEnvironment } from "./host-integrity.js";
import type { OfficialLaunch } from "./launch.js";
import { type OwnerQuery, type OwnerRejection, type ReportRejection, refused } from "./proof.js";
import { activatePackage } from "./windows-activation.js";
import { registrationProbe, type WindowsRegistration, windowsBuild } from "./windows-host.js";

interface WindowsInstance {
    pid: number;
    binary: string | null;
    created: string;
}

interface WindowsSnapshot {
    instances: (Omit<WindowsInstance, "created"> & { created: string | null })[];
    listeners: { pid: number; address: string }[];
}

interface WindowsOwner {
    sid: string;
    session: number;
}

interface WindowsHostSnapshot extends WindowsOwner {
    registration: WindowsRegistration | null;
    instances: (WindowsSnapshot["instances"][number] & WindowsOwner & { command: string })[];
    listeners: WindowsSnapshot["listeners"];
    peers: LoopbackPeer[];
}

export const windowsRunningMessage =
    "请先完全退出当前 Windows 会话中的 Codex，再从看板快捷方式启动";

export function powershellPath(): string {
    const { SystemRoot: root } = process.env;
    if (!root) throw new Error("找不到 Windows 系统目录");
    return path.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

export function powershellString(value: string): string {
    return `'${value.replaceAll("'", "''")}'`;
}

export function windowsCommand(script: string): string {
    return Buffer.from(script, "utf16le").toString("base64");
}

export function windowsPowerShell<Result>(script: string): Result {
    const command = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
${script}`;
    const output = execFileSync(
        powershellPath(),
        ["-NoProfile", "-NonInteractive", "-EncodedCommand", windowsCommand(command)],
        {
            encoding: "utf8",
            windowsHide: true,
            timeout: 12000,
            env: {
                ...officialEnvironment(),
                PSModulePath: path.join(path.dirname(powershellPath()), "Modules"),
            },
        },
    );
    return JSON.parse(output) as Result;
}

export function locateWindows() {
    if (
        process.platform !== "win32" ||
        process.arch !== "x64" ||
        !(Number(release().split(".")[2]) >= 22000)
    )
        throw new Error("请使用 Windows 11 x64 正式版。");
    const registration = windowsPowerShell<WindowsRegistration | null>(`${registrationProbe}
$os = Get-CimInstance Win32_OperatingSystem
if (!$registration -or $os.ProductType -ne 1 -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') { 'null'; exit }
$registration | ConvertTo-Json -Compress`);
    return windowsBuild(registration);
}

const desktopProcesses = `
$session = (Get-Process -Id $PID).SessionId
$processes = @(Get-CimInstance Win32_Process -Filter "Name = 'ChatGPT.exe' AND SessionId = $session" |
    Where-Object { $_.CommandLine -notmatch '\\s--type=' })`;

function unreadableOwner(record: OwnerQuery): OwnerQuery {
    const { probePid, targetPid, candidates, hasCommand, failure } = record;
    if (
        ![probePid, targetPid, candidates].every((id) => Number.isSafeInteger(id) && id > 0) ||
        typeof hasCommand !== "boolean" ||
        !["not-found", "owner-denied", "exception"].includes(failure)
    )
        throw new Error("进程身份探测结果不完整");
    return {
        source: "GetOwnerSid",
        probePid,
        targetPid,
        candidates,
        hasCommand,
        failure,
    };
}

function readWindowsSnapshot(port?: number) {
    if (port !== undefined && (!Number.isSafeInteger(port) || port <= 0 || port > 65535))
        throw new Error("无效的 TCP 端口");
    const sockets =
        port === undefined
            ? "$tcp = @()"
            : `
$tcp = @(Get-NetTCPConnection | Where-Object {
    $_.LocalPort -eq ${port} -or $_.RemotePort -eq ${port}
})`;
    const result = windowsPowerShell<
        WindowsHostSnapshot | { ownerError: OwnerQuery }
    >(`${desktopProcesses}
${registrationProbe}
${sockets}
$ownerError = $null
$instances = @(foreach ($item in $processes) {
    $failure = $null
    try {
        $owner = Invoke-CimMethod -InputObject $item -MethodName GetOwnerSid
        if ($owner.ReturnValue -ne 0) { $failure = 'owner-denied' }
    } catch {
        $failure = 'exception'
        if ($_.Exception -is [Microsoft.Management.Infrastructure.CimException] -and
            $_.Exception.NativeErrorCode.ToString() -eq 'NotFound') { $failure = 'not-found' }
    }
    if ($failure) {
        $ownerError = @{
            probePid = $PID
            targetPid = $item.ProcessId
            candidates = $processes.Count
            hasCommand = [bool]$item.CommandLine
            failure = $failure
        }
        break
    }
    $created = $null
    if ($item.CreationDate) { $created = $item.CreationDate.ToUniversalTime().Ticks.ToString() }
    @{
        pid = $item.ProcessId
        binary = $item.ExecutablePath
        created = $created
        command = $item.CommandLine
        sid = $owner.Sid
        session = $item.SessionId
    }
})
if ($ownerError) { @{ownerError=$ownerError} | ConvertTo-Json -Compress -Depth 3; exit }
$listeners = @($tcp | Where-Object { $_.State -eq 'Listen' } |
    ForEach-Object { @{ pid = $_.OwningProcess; address = $_.LocalAddress } })
$peers = @($tcp | Where-Object {
    $_.State -eq 'Established' -and $_.LocalAddress -eq '127.0.0.1' -and $_.RemoteAddress -eq '127.0.0.1'
} | ForEach-Object { @{ pid = $_.OwningProcess; local = $_.LocalPort; remote = $_.RemotePort } })
@{
    registration = $registration
    sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    session = $session
    instances = $instances
    listeners = $listeners
    peers = $peers
} | ConvertTo-Json -Compress -Depth 4`);
    return "ownerError" in result ? { ownerError: unreadableOwner(result.ownerError) } : result;
}
export function windowsSnapshot(port?: number): WindowsHostSnapshot {
    const sample = readWindowsSnapshot(port);
    if ("ownerError" in sample) throw new Error("无法确认 Windows 进程所有者");
    return sample;
}

export function windowsOwnerMatches(current: WindowsOwner, owner: WindowsOwner) {
    return (
        Number.isSafeInteger(current.session) &&
        current.session > 0 &&
        current.session === owner.session &&
        /^S-1-[0-9-]+$/.test(current.sid) &&
        current.sid === owner.sid
    );
}

function matchesActivation(command: string, binary: string) {
    const match = /^(?:"([^"]+)"|([^"\s]+))[ \t]+(.+)$/.exec(command.trimEnd());
    if (!match || (match[1] ?? match[2]) !== binary) return false;
    return match[3] === debugArguments.join(" ");
}

function windowsIdentityFailure(
    launch: OfficialLaunch,
    snapshot: WindowsHostSnapshot,
    installed: ReturnType<typeof windowsBuild>,
): OwnerRejection | undefined {
    const [instance] = snapshot.instances;
    if (snapshot.instances.length !== 1 || !instance) return "process-count";
    if (!windowsOwnerMatches(snapshot, instance)) return "user-session";
    if (instance.pid !== launch.pid) return "process-pid";
    if (instance.created !== launch.created) return "process-birth";
    if (
        installed.build !== launch.build ||
        installed.dataDir !== launch.dataDir ||
        installed.appDir !== launch.appDir ||
        installed.binary !== launch.binary
    )
        return "package-identity";
    if (!matchesActivation(instance.command, installed.binary)) return "process-arguments";
    if (!sameExecutable(instance.binary, installed.binary)) return "process-image";
    return undefined;
}

export function windowsHostOwner(
    launch: OfficialLaunch,
    port?: number,
    connected = false,
    clientPort?: number,
    report?: ReportRejection,
) {
    if (!launch.created || !launch.build || process.arch !== "x64")
        return refused(report, "host-identity");
    const snapshot = readWindowsSnapshot(port);
    if ("ownerError" in snapshot) {
        report?.("process-owner-query", snapshot.ownerError);
        return false;
    }
    const installed = windowsBuild(snapshot.registration);
    const mismatch = windowsIdentityFailure(launch, snapshot, installed);
    if (mismatch) return refused(report, mismatch);
    if (port === undefined) return !connected;
    if (!windowsDebugInstance(snapshot, launch)) {
        const [listener] = snapshot.listeners;
        if (!listener || snapshot.listeners.length !== 1) return refused(report, "listener-count");
        if (listener.pid !== launch.pid) return refused(report, "listener-owner");
        return refused(report, "listener-address");
    }
    return (
        !connected ||
        ownsLoopbackConnection(snapshot.peers, launch.pid, port, clientPort) ||
        refused(report, "connection-owner")
    );
}

export function windowsProcessCreated(pid: number): string | null {
    if (!Number.isSafeInteger(pid) || pid <= 0) return null;
    return windowsPowerShell<string | null>(`
$service = Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}'
if (!$service.CreationDate) { 'null'; exit }
$service.CreationDate.ToUniversalTime().Ticks.ToString() | ConvertTo-Json -Compress`);
}

function sameExecutable(left: string | null, right: string): boolean {
    return (
        left !== null &&
        path.win32.normalize(left).toLowerCase() === path.win32.normalize(right).toLowerCase()
    );
}

export function windowsDebugInstance(
    snapshot: WindowsSnapshot,
    launch: { pid: number; binary: string; created?: string },
): WindowsInstance | null {
    const [instance] = snapshot.instances;
    if (snapshot.instances.length > 1) throw new Error(windowsRunningMessage);
    if (!instance || instance.pid !== launch.pid || !sameExecutable(instance.binary, launch.binary))
        return null;
    if (!instance.created || (launch.created !== undefined && instance.created !== launch.created))
        return null;
    const [listener] = snapshot.listeners;
    return snapshot.listeners.length === 1 &&
        listener?.pid === launch.pid &&
        listener.address === "127.0.0.1"
        ? { ...instance, created: instance.created }
        : null;
}

export function startWindows(installation: ReturnType<typeof locateWindows>) {
    const child = windowsPowerShell<{ pid: number; created: string } | "unverified" | null>(`
$mutex = [Threading.Mutex]::new($false, 'Local\\CodexEnhancer.AppLaunch')
try {
    try { $locked = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { 'null'; exit }
    ${desktopProcesses}
    if ($processes.Count) { 'null'; exit }
    ${registrationProbe}
    if (!$registration -or $registration.name -cne ${powershellString(installation.packageName)} -or $registration.status -ne 'Ok' -or
        $registration.appDir -ne ${powershellString(installation.appDir)} -or $registration.signature -ne 'Store' -or
        $registration.development) { 'null'; exit }
    ${activatePackage}
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}`);
    if (child === "unverified")
        throw new Error(
            "启动后无法核实 Windows 安装包。请保存工作并完全退出 Codex，确认调试端口已关闭，再从官方入口启动。",
        );
    if (!child) throw new Error(windowsRunningMessage);
    if (!Number.isSafeInteger(child.pid) || child.pid <= 0 || !/^\d+$/.test(child.created))
        throw new Error("无法确认官方 Codex 启动进程");
    return child;
}
