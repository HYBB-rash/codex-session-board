import { execFileSync } from "node:child_process";
import * as path from "node:path";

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
        { encoding: "utf8", windowsHide: true, timeout: 12000 },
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

export function windowsSnapshot(port: number): WindowsSnapshot {
    return windowsPowerShell<WindowsSnapshot>(`${desktopProcesses}
$instances = @($processes | ForEach-Object {
        @{
            pid = $_.ProcessId
            binary = $_.ExecutablePath
            created = if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().Ticks.ToString() }
        }
    })
$listeners = @(Get-NetTCPConnection -State Listen -LocalPort ${port} -ErrorAction SilentlyContinue |
    ForEach-Object { @{ pid = $_.OwningProcess; address = $_.LocalAddress } })
@{ instances = $instances; listeners = $listeners } | ConvertTo-Json -Compress -Depth 4`);
}

export function windowsProcessCreated(pid: number): string | null {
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

export function windowsInstance(
    snapshot: WindowsSnapshot,
    launch: { pid: number; binary: string; created?: string },
): WindowsInstance | null {
    const [instance] = snapshot.instances;
    if (snapshot.instances.length > 1) throw new Error(windowsRunningMessage);
    if (!instance || instance.pid !== launch.pid || !sameExecutable(instance.binary, launch.binary))
        return null;
    if (!instance.created || (launch.created !== undefined && instance.created !== launch.created))
        return null;
    return { ...instance, created: instance.created };
}

export function windowsPortOwner(snapshot: WindowsSnapshot, pid: number): boolean {
    const [listener] = snapshot.listeners;
    return (
        snapshot.listeners.length === 1 && listener?.pid === pid && listener.address === "127.0.0.1"
    );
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
