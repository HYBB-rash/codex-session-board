import { execFileSync } from "node:child_process";
import * as path from "node:path";
import { type LoopbackPeer, ownsLoopbackConnection } from "./connection-owner.js";
import { defaultDebugArguments, officialEnvironment } from "./host-integrity.js";
import type { OfficialLaunch } from "./launch.js";
import { registrationProbe, type WindowsRegistration, windowsBuild } from "./windows-host.js";

interface WindowsInstallation {
    appDir: string;
    binary: string;
    alias: string;
}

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

function windowsCommand(script: string): string {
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

export function locateWindows(): WindowsInstallation {
    const installation = windowsPowerShell<WindowsInstallation | null>(`
$package = Get-AppxPackage -Name OpenAI.Codex | Where-Object {
    $_.PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0' -and $_.Architecture -eq 'X64'
} | Select-Object -First 1
$alias = Join-Path $env:LOCALAPPDATA 'Microsoft\\WindowsApps\\chatgpt-desktop.exe'
if (!$package -or !(Test-Path -LiteralPath $alias)) { 'null'; exit }
@{
    appDir = $package.InstallLocation
    binary = Join-Path $package.InstallLocation 'app\\ChatGPT.exe'
    alias = $alias
} | ConvertTo-Json -Compress`);
    if (!installation)
        throw new Error("请安装 Windows x64 版官方 Codex，并启用 chatgpt-desktop.exe 应用执行别名");
    return installation;
}

const desktopProcesses = `
$session = (Get-Process -Id $PID).SessionId
$processes = @(Get-CimInstance Win32_Process -Filter "Name = 'ChatGPT.exe' AND SessionId = $session" |
    Where-Object { $_.CommandLine -notmatch '\\s--type=' })`;

export function windowsSnapshot(port?: number) {
    if (port !== undefined && (!Number.isSafeInteger(port) || port <= 0 || port > 65535))
        throw new Error("无效的 TCP 端口");
    const sockets =
        port === undefined
            ? "$tcp = @()"
            : `
$tcp = @(Get-NetTCPConnection -State Listen,Established | Where-Object {
    $_.LocalPort -eq ${port} -or $_.RemotePort -eq ${port}
})`;
    return windowsPowerShell<WindowsHostSnapshot>(`${desktopProcesses}
${registrationProbe}
${sockets}
$instances = @($processes | ForEach-Object {
    $owner = Invoke-CimMethod -InputObject $_ -MethodName GetOwnerSid
    if ($owner.ReturnValue -ne 0) { throw 'Unverifiable process owner' }
    @{
        pid = $_.ProcessId
        binary = $_.ExecutablePath
        created = if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().Ticks.ToString() }
        command = $_.CommandLine
        sid = $owner.Sid
        session = $_.SessionId
    }
})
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

export function windowsHostOwner(
    launch: OfficialLaunch,
    port?: number,
    connected = false,
    clientPort?: number,
) {
    if (!launch.created || !launch.build || process.arch !== "x64") return false;
    const snapshot = windowsSnapshot(port);
    const installed = windowsBuild(snapshot.registration);
    const [instance] = snapshot.instances;
    if (
        snapshot.instances.length !== 1 ||
        !instance ||
        !windowsOwnerMatches(snapshot, instance) ||
        instance.pid !== launch.pid ||
        instance.created !== launch.created ||
        !defaultDebugArguments(instance.command.split(/\s+/)) ||
        !sameExecutable(instance.binary, installed.binary)
    )
        return false;
    if (
        installed.build !== launch.build ||
        installed.dataDir !== launch.dataDir ||
        installed.appDir !== launch.appDir ||
        installed.binary !== launch.binary
    )
        return false;
    if (port === undefined) return !connected;
    if (!windowsDebugInstance(snapshot, launch)) return false;
    return !connected || ownsLoopbackConnection(snapshot.peers, launch.pid, port, clientPort);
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

export function startWindows(alias: string): number {
    const pid = windowsPowerShell<number | null>(`
$mutex = [Threading.Mutex]::new($false, 'Local\\CodexEnhancer.AppLaunch')
try {
    try { $locked = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { 'null'; exit }
    ${desktopProcesses}
    if ($processes.Count) { 'null'; exit }
    $child = Start-Process -FilePath ${powershellString(alias)} -WorkingDirectory $env:USERPROFILE -ArgumentList '--remote-debugging-port=0','--remote-debugging-address=127.0.0.1' -PassThru
    $child.Id
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}`);
    if (pid === null) throw new Error(windowsRunningMessage);
    if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error("无法确认官方 Codex 启动进程");
    return pid;
}
