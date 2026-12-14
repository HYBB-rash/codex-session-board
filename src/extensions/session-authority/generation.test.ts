import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { DesktopConnection, HostConnection } from "../desktop/connection.js";
import { createHostStore } from "./task-store.js";

test("legacy host journals cannot be opened as current, merged or silently skipped", {
    skip: process.platform === "win32",
}, async (t) => {
    const root = mkdtempSync(join(tmpdir(), "enhancer-old-writer-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const scope = "b".repeat(64);
    const identity = { accountId: "fixture", userId: "reader" };
    const desktop = {
        dataHome: async () => root,
        taskCommand: async (_connection: unknown, cwd: string, [program, ...args]: string[]) => {
            assert.ok(program);
            return { exitCode: spawnSync(program, args, { cwd }).status };
        },
    } as unknown as DesktopConnection;
    for (const type of ["tasks", "priorities"]) {
        const namespace = `enhancer-${type}-v1`;
        const previous = join(root, `${namespace}-${scope}`);
        mkdirSync(previous);
        const marker = join(previous, "identity");
        writeFileSync(marker, "old");
        assert.throws(() => createHostStore(desktop, namespace, String), /独立恢复/);
        const store = createHostStore(desktop, `enhancer-${type}-v2`, String);
        await assert.rejects(store.open({} as HostConnection, scope, identity), /旧版账本/);
        assert.equal(readFileSync(marker, "utf8"), "old");
        assert.ok(!readdirSync(root).some((name) => name.includes("-v2-")));
    }
});
