import type { DesktopConnection, HostConnection } from "../desktop/connection.js";
import { dataHomePath, ledgerPath } from "../desktop/host-path.js";
import { type DesktopAccount, isUuid, localHostId } from "../desktop/identity.js";
import { sha256Hex } from "../encoding.js";

const powershell = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";

export const sandboxHomeRead = `
function Test-SandboxHomeRead($entry, $rule) {
    $profileRoot = [Environment]::GetFolderPath('UserProfile')
    if (!$profileRoot -or $entry.FullName -cne [IO.Path]::Combine($profileRoot, '.codex')) { return $false }
    if ($rule.IsInherited -or $rule.AccessControlType -ne 'Allow' -or
        $rule.InheritanceFlags -ne [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit' -or
        $rule.PropagationFlags -ne 'None' -or
        $rule.FileSystemRights -ne [Security.AccessControl.FileSystemRights]'ReadAndExecute, Synchronize') { return $false }
    $account = [Security.Principal.NTAccount]::new([Environment]::MachineName, 'CodexSandboxUsers')
    $principal = $rule.IdentityReference
    return $sid.AccountDomainSid.Equals($principal.AccountDomainSid) -and
        $account.Translate([Security.Principal.SecurityIdentifier]).Equals($principal) -and
        $principal.Translate([Security.Principal.NTAccount]).Value -ieq $account.Value
}
`;

const privateDirectory = String.raw`
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (![Environment]::Is64BitProcess -or [Environment]::SystemDirectory -ine 'C:\Windows\System32') { throw 'unsupported' }
$cwd = [IO.DirectoryInfo]::new([IO.Directory]::GetCurrentDirectory())
if ($cwd.FullName -cne $request.cwd) { throw 'cwd' }
$drive = [IO.DriveInfo]::new($cwd.Root.FullName)
if ($drive.DriveType -ne 'Fixed' -or $drive.DriveFormat -ne 'NTFS') { throw 'volume' }
for ($parent = $cwd; $null -ne $parent; $parent = $parent.Parent) {
    if (!$parent.Exists -or ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'link' }
}
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
${sandboxHomeRead}
function Assert-Private($entry, [bool]$checkHome = $false) {
    $entry.Refresh()
    if (!$entry.Exists -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'entry' }
    $acl = $entry.GetAccessControl()
    $type = [Security.Principal.SecurityIdentifier]
    if ($acl.GetOwner($type).Value -cne $sid.Value) { throw 'owner' }
    $granted = $false
    $sandboxRead = $false
    foreach ($rule in $acl.GetAccessRules($true, $true, $type)) {
        if ($rule.AccessControlType -ne 'Allow') { continue }
        $who = $rule.IdentityReference.Value
        if ($who -ceq $sid.Value) { $granted = $true }
        elseif ($who -notin @('S-1-5-18','S-1-5-32-544')) {
            if (!$checkHome -or $sandboxRead -or !(Test-SandboxHomeRead $entry $rule)) { throw 'acl' }
            $sandboxRead = $true
        }
    }
    if (!$granted) { throw 'permission' }
}
$dir = [IO.DirectoryInfo]::new($request.directory)
$old = $dir.Name.Replace('-v2-', '-v1-')
if ($dir.Parent.GetFileSystemInfos($old).Length -ne 0) { throw 'legacy ledger requires independent recovery' }
if ($request.mode -eq 'open') {
    Assert-Private $cwd $true
    if ($dir.Parent.FullName -cne $cwd.FullName) { throw 'parent' }
    if (!$dir.Exists) {
        $acl = [Security.AccessControl.DirectorySecurity]::new()
        $acl.SetOwner($sid)
        $acl.SetAccessRuleProtection($true,$false)
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
        $dir.Create($acl)
    }
} else {
    if ($sid.Value -cne $request.sid -or $dir.FullName -cne $cwd.FullName) { exit 73 }
    Assert-Private $dir.Parent $true
}
Assert-Private $dir
if (!$dir.GetAccessControl().AreAccessRulesProtected) { throw 'inheritance' }
$identity = [IO.FileInfo]::new([IO.Path]::Combine($dir.FullName,'identity'))
function Write-New($path, $value) {
    $stream = [IO.File]::Open($path,'CreateNew','Write','None')
    try {
        $bytes = [Text.Encoding]::ASCII.GetBytes($value)
        $stream.Write($bytes,0,$bytes.Length)
        $stream.Flush($true)
    } finally { $stream.Dispose() }
}
if ($request.mode -eq 'open') {
    if (!$identity.Exists -and $dir.GetFileSystemInfos().Length -eq 0) {
        $temp = [IO.Path]::Combine($dir.FullName,'.initial-' + $request.nonce)
        Write-New $temp ([guid]::NewGuid().ToString())
        try { [IO.File]::Move($temp,$identity.FullName) }
        catch [IO.IOException] { if (![IO.File]::Exists($identity.FullName)) { throw } }
        finally { [IO.File]::Delete($temp) }
    }
}
if ($request.mode -in @('open','inspect')) {
    foreach ($entry in $dir.GetFileSystemInfos()) {
        if ($entry -isnot [IO.FileInfo]) { throw 'unexpected directory' }
        if (!$entry.Name.StartsWith('.')) { Assert-Private $entry }
    }
}
Assert-Private $identity
`;

const publication = String.raw`
function Digest($path) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($path))).Replace('-','').ToLowerInvariant() }
    finally { $sha.Dispose() }
}
$lease = $identity.Open('Open','Read','Read')
try {
    $id = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($identity.FullName))
    if ($request.mode -ne 'open' -and $id -cne $request.id) { exit 73 }
    if ($request.mode -eq 'publish' -or $request.mode -eq 'probe') {
        $source = [IO.FileInfo]::new([IO.Path]::Combine($dir.FullName,$request.draft))
        $destination = [IO.FileInfo]::new([IO.Path]::Combine($dir.FullName,$request.name))
        Assert-Private $source
        $staged = $source.Open('Open','ReadWrite','None')
        $sha = [Security.Cryptography.SHA256]::Create()
        try {
            $staged.Flush($true)
            $digest = [BitConverter]::ToString($sha.ComputeHash($staged)).Replace('-','').ToLowerInvariant()
            if ($digest -cne $request.digest) { throw 'staging' }
        } finally { $sha.Dispose(); $staged.Dispose() }
        if ($request.mode -eq 'probe') {
            Write-New $destination.FullName $request.nonce
            try {
                $collision = $false
                try { [IO.File]::Move($source.FullName,$destination.FullName) }
                catch [IO.IOException] { $collision = $true }
                if (!$collision -or [IO.File]::ReadAllText($destination.FullName) -cne $request.nonce) { throw 'overwrite' }
            } finally { $destination.Delete() }
        }
        try { [IO.File]::Move($source.FullName,$destination.FullName) }
        catch [IO.IOException] {
            Assert-Private $destination
            if ((Digest $destination.FullName) -cne $request.digest) { exit 74 }
            Assert-Private $source
            if ((Digest $source.FullName) -cne $request.digest) { throw 'staging' }
            $source.Delete()
        }
        Assert-Private $destination
        if ((Digest $destination.FullName) -cne $request.digest) { throw 'readback' }
    }
    [Console]::WriteLine($request.nonce + ':' + $id + ':' + $sid.Value)
} finally { $lease.Dispose() }
`;

function conflict() {
    return Object.assign(new Error("Windows 账本身份或修订已变更，请刷新后重新核对"), {
        name: "TaskConflict",
    });
}

interface LedgerIdentity {
    sid: string;
    id: string;
}

type Action =
    | { mode: "open" }
    | ({ mode: "inspect" } & LedgerIdentity)
    | ({ mode: "probe" | "publish"; draft: string; name: string; digest: string } & LedgerIdentity);

interface Location {
    desktop: DesktopConnection;
    connection: HostConnection;
    directory: string;
    home: string;
    owner: DesktopAccount;
}

async function execute({ desktop, connection, home, directory }: Location, action: Action) {
    const cwd = action.mode === "open" ? home : directory;
    const nonce = crypto.randomUUID();
    const bytes = new TextEncoder().encode(JSON.stringify({ ...action, cwd, directory, nonce }));
    const input = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
    const request = `$request = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${input}')) | ConvertFrom-Json`;
    const command = [
        powershell,
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        request + privateDirectory + publication,
    ];
    const reply = await desktop.taskCommand(connection, cwd, command, {
        readOnly: action.mode === "inspect",
    });
    if (reply.exitCode === 73 || reply.exitCode === 74) throw conflict();
    const [challenge, id, sid, ...extra] = reply.stdout?.trim().split(":") ?? [];
    if (
        reply.exitCode !== 0 ||
        challenge !== nonce ||
        !isUuid(id) ||
        !sid ||
        !/^S-1-5-21-(?:\d+-){3}\d+$/.test(sid) ||
        extra.length
    )
        throw new Error("Windows 账本未能核验 NTFS、所有者、私有权限或排他提交");
    if (action.mode !== "open" && (id !== action.id || sid !== action.sid)) throw conflict();
    return { id, sid };
}

async function verifyHome({ desktop, connection, home, owner }: Location) {
    if ((await desktop.dataHome(connection, owner)) !== home) throw conflict();
}

async function inspect(location: Location, identity: LedgerIdentity) {
    await verifyHome(location);
    await execute(location, { mode: "inspect", ...identity });
}

async function publish(
    location: Location,
    identity: LedgerIdentity,
    data: string,
    name?: string,
    beforeCommit?: () => void,
) {
    const { desktop, connection, directory } = location;
    const files = desktop.taskFiles;
    const draft = `.draft-${crypto.randomUUID()}`;
    const temporary = ledgerPath(directory, draft);
    const destination = name ?? `.probe-${crypto.randomUUID()}`;
    const path = ledgerPath(directory, destination);
    if (
        name !== undefined &&
        !/^(?:session\.)?[a-f0-9-]{36}\.[0-9]+\.(?:json|archive(?:\.settled)?)$/.test(name)
    )
        throw new Error("Windows 账本修订名无效");
    const digest = await sha256Hex(data);
    await inspect(location, identity);
    try {
        await files.write(connection, temporary, data);
        await verifyHome(location);
        beforeCommit?.();
        await execute(location, {
            mode: name ? "publish" : "probe",
            ...identity,
            draft,
            name: destination,
            digest,
        });
        if (
            (await files.read(connection, path)) !== data ||
            (await files.read(connection, ledgerPath(directory, "identity"))) !== identity.id
        )
            throw conflict();
        if (!name) await files.remove(connection, path);
        return data;
    } catch (error) {
        await removeDraft(location, identity, temporary, data).catch(() => undefined);
        throw error;
    }
}

async function removeDraft(
    location: Location,
    identity: LedgerIdentity,
    temporary: string,
    data: string,
) {
    const { desktop, connection } = location;
    await inspect(location, identity);
    if ((await desktop.taskFiles.read(connection, temporary)) === data)
        await desktop.taskFiles.remove(connection, temporary);
}

export async function openWindowsLedger(location: Location) {
    const { connection, directory, home, owner } = location;
    if (
        connection.hostId !== localHostId ||
        !/^[a-z]:\\/i.test(home) ||
        dataHomePath(home) !== home ||
        !directory.startsWith(`${home}\\`) ||
        !/^enhancer-(?:tasks|priorities)-v2-[a-f0-9]{64}$/.test(directory.slice(home.length + 1))
    )
        throw new Error("Windows 账本需要可核验的本机固定磁盘");
    const target = { ...location, owner: { accountId: owner.accountId, userId: owner.userId } };
    const identity = await execute(target, { mode: "open" });
    await publish(target, identity, crypto.randomUUID());
    return {
        id: identity.id,
        inspect: () => inspect(target, identity),
        publish: (name: string, data: string, beforeCommit?: () => void) =>
            publish(target, identity, data, name, beforeCommit),
    };
}
