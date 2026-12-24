import assert from "node:assert/strict";
import { type ChildProcess, execFile, fork } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { promisify } from "node:util";
import { isTaskConflict } from "./task-store.js";
import { sandboxHomeRead } from "./windows-ledger.js";
import { controller, powershell } from "./windows-ledger-fixture.js";

const skip =
    (process.platform !== "win32" || process.arch !== "x64") &&
    "requires native Windows x64 NTFS and Windows PowerShell";
const exec = promisify(execFile);
const privateHome = `
$ErrorActionPreference = 'Stop'
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = [Security.AccessControl.DirectorySecurity]::new()
$acl.SetAccessRuleProtection($true,$false)
$acl.SetOwner($user)
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($user,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
$dir = [IO.DirectoryInfo]::new([IO.Path]::Combine([IO.Directory]::GetCurrentDirectory(), 'home'))
$dir.Create($acl)`;

async function prepare(t: TestContext) {
    assert.match(tmpdir(), /^[a-z]:\\/i);
    const root = await mkdtemp(join(await realpath(tmpdir()), "enhancer-ledger-test-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    await exec(powershell, ["-NoProfile", "-NonInteractive", "-Command", privateHome], {
        cwd: root,
    });
    return join(root, "home");
}

test("only the exact local sandbox read grant on the default Windows home qualifies", {
    skip,
}, async (t) => {
    const check = `
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
${sandboxHomeRead}
$profileRoot = [Environment]::GetFolderPath('UserProfile')
$parent = [IO.DirectoryInfo]::new([IO.Path]::Combine($profileRoot, '.codex'))
$child = [IO.DirectoryInfo]::new([IO.Path]::Combine($parent.FullName, 'enhancer-tasks-v2-test'))
$custom = [IO.DirectoryInfo]::new([IO.Path]::Combine($profileRoot, 'other', '.codex'))
function Grant($principal, $rights = 'ReadAndExecute', $inherit = 'ContainerInherit,ObjectInherit', $flags = 'None') {
    return [Security.AccessControl.FileSystemAccessRule]::new($principal,$rights,$inherit,$flags,'Allow')
}
$group = Get-LocalGroup -Name CodexSandboxUsers -ErrorAction SilentlyContinue
if (!$group -or !$group.SID.AccountDomainSid.Equals($sid.AccountDomainSid)) { Write-Output 'no-group'; exit 0 }
if (Test-SandboxHomeRead $parent (Grant $sid)) { throw 'unrelated user' }
$reader = Grant $group.SID
if (!(Test-SandboxHomeRead $parent $reader)) { throw 'default home' }
if (Test-SandboxHomeRead $child $reader) { throw 'ledger' }
if (Test-SandboxHomeRead $custom $reader) { throw 'other path' }
if (Test-SandboxHomeRead $parent (Grant $group.SID 'Modify')) { throw 'write' }
if (Test-SandboxHomeRead $parent (Grant $group.SID 'ReadAndExecute' 'None')) { throw 'inheritance' }
if (Test-SandboxHomeRead $parent (Grant $group.SID 'ReadAndExecute' 'ContainerInherit,ObjectInherit' 'InheritOnly')) { throw 'propagation' }
Write-Output 'pass'`;
    const { stdout } = await exec(powershell, ["-NoProfile", "-NonInteractive", "-Command", check]);
    if (stdout.trim() === "no-group") return t.skip("requires a local Codex sandbox group");
    assert.equal(stdout.trim(), "pass");
});

test("native Windows NTFS and PowerShell preserve exactly one competing revision in each ledger", {
    skip,
}, async (t) => {
    const home = await prepare(t);
    for (const namespace of ["enhancer-tasks-v2", "enhancer-priorities-v2"] as const) {
        const left = await controller(home, namespace);
        const right = await controller(home, namespace);
        assert.equal(left.target.id, right.target.id);
        const key = (namespace === "enhancer-tasks-v2" ? "" : "session.") + crypto.randomUUID();
        const writes = [left, right].map(({ store, target }, index) =>
            store.revision(target, key, 1, `内容 ${index}`),
        );
        const results = await Promise.allSettled(writes);
        const winner = results.find((result) => result.status === "fulfilled");
        const loser = results.find((result) => result.status === "rejected");
        assert.ok(winner && loser && isTaskConflict(loser.reason));
        assert.equal(await left.store.revision(left.target, key, 1), winner.value);
        assert.equal(await right.store.revision(right.target, key, 1), winner.value);
        assert.deepEqual(
            (await readdir(left.directory)).sort(),
            [`${key}.1.json`, "identity"].sort(),
        );
    }
});

test("native Windows rejects replaced ledger identity and inherited permissions without changing them", {
    skip,
}, async (t) => {
    const home = await prepare(t);
    const { directory, store, target } = await controller(home);
    const key = crypto.randomUUID();
    const replacement = crypto.randomUUID();
    await assert.rejects(
        store.revision(target, key, 1, "test", () => {
            writeFileSync(join(directory, "identity"), replacement);
        }),
        isTaskConflict,
    );
    assert.equal(await readFile(join(directory, "identity"), "utf8"), replacement);
    assert.ok(!(await readdir(directory)).includes(`${key}.1.json`));
    const inherit = `
    $ErrorActionPreference = 'Stop'
    $dir = [IO.DirectoryInfo]::new([IO.Directory]::GetCurrentDirectory())
    $acl = $dir.GetAccessControl()
    $acl.SetAccessRuleProtection($false,$false)
    $dir.SetAccessControl($acl)`;
    await exec(powershell, ["-NoProfile", "-NonInteractive", "-Command", inherit], {
        cwd: directory,
    });
    await assert.rejects(controller(home), /未能核验/);
    await assert.rejects(controller(home), /未能核验/);
});

function writer(t: TestContext, home: string, key: string, mode: string) {
    const worker = fork(join(__dirname, "windows-ledger-fixture.js"), [home, key, mode], {
        timeout: 45000,
    });
    t.after(() => {
        if (worker.exitCode === null && worker.signalCode === null) worker.kill();
    });
    return worker;
}

async function response(worker: ChildProcess) {
    const signal = AbortSignal.timeout(30000);
    const [value] = await Promise.race([
        once(worker, "message", { signal }),
        once(worker, "exit", { signal }).then(([code]) =>
            assert.fail(`writer exited with ${code}`),
        ),
    ]);
    return value;
}

test("independent Windows controllers read the sole NTFS winner and recover a lost publish receipt", {
    skip,
}, async (t) => {
    const home = await prepare(t);
    const { store, target, directory } = await controller(home);
    const key = crypto.randomUUID();
    const workers = [writer(t, home, key, "left"), writer(t, home, key, "right")];
    const identities = await Promise.all(workers.map(response));
    assert.equal(new Set(identities.map((i) => i.pid)).size, 2);
    assert.ok(identities.every((i) => i.ledger === target.id));
    const replies = Promise.all(workers.map(response));
    for (const worker of workers) worker.send("commit");
    const results = await replies;
    assert.equal(results.filter((r) => r.committed).length, 1);
    const winner = await store.revision(target, key, 1);
    assert.equal(winner, results[0]?.committed ? "left" : "right");
    assert.ok(results.every((r) => r.observed === winner));
    const lost = crypto.randomUUID();
    const crash = writer(t, home, lost, "lose");
    assert.equal((await response(crash)).ledger, target.id);
    const exit = once(crash, "exit");
    crash.send("commit");
    assert.equal((await exit)[0], 73);
    const fresh = await controller(home);
    assert.equal(await fresh.store.revision(fresh.target, lost, 1), "lose");
    await assert.rejects(fresh.store.revision(fresh.target, lost, 1, "overwrite"), isTaskConflict);
    assert.equal(await fresh.store.revision(fresh.target, lost, 1, "lose"), "lose");
    assert.deepEqual(
        (await readdir(directory)).sort(),
        ["identity", `${key}.1.json`, `${lost}.1.json`].sort(),
    );
});
