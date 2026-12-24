import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { authorityIssue } from "../../i18n/wire/authority.js";
import { createDesktopConnection, localHostId } from "../desktop/connection.js";
import { createHostStore } from "./task-store.js";

test("the host task journal opens only its own private account directory", {
    skip: process.platform === "win32",
}, async (t) => {
    const root = mkdtempSync(join(tmpdir(), "enhancer-journal-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const scope = "b".repeat(64);
    const identity = { accountId: "fixture", userId: "reader" };
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: [localHostId] }),
        sidebar: async () => root,
        send: async () => assert.fail("unexpected host request"),
    });
    desktop.knownHosts();
    const connection = desktop.capture(localHostId);
    desktop.taskFiles.read = async (_, path) => readFileSync(path, "utf8");
    const directory = join(root, `enhancer-tasks-v2-${scope}`);
    const id = crypto.randomUUID();
    mkdirSync(directory);
    writeFileSync(join(directory, "identity"), id);
    desktop.taskFiles.list = async (_, path) => {
        assert.equal(path, directory);
        return [{ fileName: "identity", isFile: true }];
    };
    desktop.taskCommand = async (_, cwd, [program, ...args]) => {
        assert.ok(program);
        assert.deepEqual(args.slice(3), [directory]);
        return { exitCode: spawnSync(program, args, { cwd }).status ?? -1 };
    };
    const store = createHostStore(desktop, String);
    assert.equal((await store.open(connection, scope, identity)).id, id);
    assert.equal(statSync(directory).mode & 0o777, 0o700);
    rmSync(directory, { recursive: true });
    symlinkSync(root, directory);
    await assert.rejects(store.open(connection, scope, identity), {
        message: authorityIssue.directory,
    });
});
