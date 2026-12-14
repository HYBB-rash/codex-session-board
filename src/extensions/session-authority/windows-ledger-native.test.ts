import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, realpath, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { promisify } from "node:util";
import { createDesktopConnection, localHostId } from "../desktop/connection.js";
import { createHostStore, isTaskConflict } from "./task-store.js";

const skip =
    (process.platform !== "win32" || process.arch !== "x64") &&
    "requires native Windows x64 NTFS and Windows PowerShell";
const powershell = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const exec = promisify(execFile);
const account = { accountId: "a", userId: "u" };
const scope = "a".repeat(64);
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

async function controller(home: string, namespace = "enhancer-tasks-v2") {
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: [localHostId] }),
        async sidebar() {
            return home;
        },
        async send() {
            assert.fail("unexpected host request");
        },
    });
    desktop.knownHosts();
    const connection = desktop.capture(localHostId);
    const directory = join(home, `${namespace}-${scope}`);
    function inside(path: string) {
        assert.ok(path.startsWith(`${directory}\\`) && !path.includes(".."));
        return path;
    }
    desktop.taskFiles.read = (_, path) => readFile(inside(path), "utf8");
    desktop.taskFiles.write = (_, path, data) => writeFile(inside(path), data, { flag: "wx" });
    desktop.taskFiles.remove = (_, path) => unlink(inside(path));
    desktop.taskCommand = async (_, cwd, [exe, ...args]) => {
        assert.equal(exe, powershell);
        assert.ok(cwd === home || cwd === directory);
        try {
            const { stdout } = await exec(powershell, args, { cwd, timeout: 5000 });
            return { exitCode: 0, stdout };
        } catch (error) {
            const code = (error as { code?: unknown }).code;
            if (typeof code !== "number") throw error;
            return { exitCode: code };
        }
    };
    const store = createHostStore(desktop, namespace, (value: string) => value);
    const target = await store.open(connection, scope, account);
    return { directory, target, store };
}

test("native Windows NTFS and PowerShell preserve exactly one competing revision in each ledger", {
    skip,
}, async (t) => {
    const home = await prepare(t);
    for (const namespace of ["enhancer-tasks-v2", "enhancer-priorities-v2"]) {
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
