import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { createDesktopConnection, localHostId } from "../desktop/connection.js";
import { createHostStore, type HostStoreNamespace, isTaskConflict } from "./task-store.js";

export const powershell = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const exec = promisify(execFile);
const account = { accountId: "a", userId: "u" };
const scope = "a".repeat(64);

export async function controller(
    home: string,
    namespace: HostStoreNamespace = "enhancer-tasks-v2",
) {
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
    return { directory, target, store, desktop };
}

async function runWriter() {
    const [, , home, key, value] = process.argv;
    assert.ok(home && key && value && process.send && process.platform === "win32");
    const { store, target, desktop } = await controller(home);
    const ready = once(process, "message");
    process.send({ pid: process.pid, ledger: target.id });
    await ready;
    if (value === "lose") {
        const execute = desktop.taskCommand;
        desktop.taskCommand = async (...args) => {
            const result = await execute(...args);
            if (!args[3]?.readOnly && result.exitCode === 0) process.exit(73);
            return result;
        };
    }
    let committed = false;
    try {
        await store.revision(target, key, 1, value);
        committed = true;
    } catch (error) {
        if (!isTaskConflict(error)) throw error;
    }
    const observed = await store.revision(target, key, 1);
    process.send({ committed, observed });
    process.disconnect?.();
}

if (require.main === module && process.send) void runWriter();
