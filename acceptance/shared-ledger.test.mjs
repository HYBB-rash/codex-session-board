import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createBoardFixture } from "./typescript-fixture.mjs";

if (process.argv[2] === "--ledger-writer") {
    const [, , , directory, surface, userId] = process.argv;
    globalThis.window = globalThis;
    const { service } = createBoardFixture(directory, [], { surface, userId });
    await service.refresh();
    process.on("message", async ({ state, version }) => {
        try {
            const value = await service.request("/api/column-sort", {
                state,
                version,
                field: "updated_at",
                direction: "asc",
            });
            process.send(value);
        } catch (error) {
            process.send({ error: error.message });
        }
    });
    process.send("ready");
} else {
    test("independent desktop and official processes arbitrate one disk ledger and isolate accounts", {
        timeout: 15000,
    }, async (context) => {
        const directory = await mkdtemp(join(tmpdir(), "board-ledger-process-"));
        context.after(() => rm(directory, { recursive: true, force: true }));
        const account = JSON.stringify(["acceptance-account", "first"]);
        const historical = { field: "updated_at", direction: "desc", version: 3 };
        await writeFile(
            join(directory, "ledger.json"),
            JSON.stringify({
                [account]: { batches: [], columnSorts: { deferred: historical } },
            }),
        );
        const start = async (surface, userId = "first") => {
            const child = fork(
                import.meta.filename,
                ["--ledger-writer", directory, surface, userId],
                { execArgv: [] },
            );
            context.after(() => child.kill());
            assert.deepEqual(await once(child, "message"), ["ready", undefined]);
            return async (state, version = 0) => {
                const replied = once(child, "message");
                child.send({ state, version });
                return (await replied)[0];
            };
        };
        const [desktop, official, unrelated] = await Promise.all([
            start("desktop"),
            start("official"),
            start("official", "second"),
        ]);
        const [first, second, separate] = await Promise.all([
            desktop("review"),
            official("review"),
            unrelated("blocked"),
        ]);
        assert.equal(separate.ok, true);
        assert.equal([first, second].filter(({ ok }) => ok).length, 1);
        const loser = first.ok ? official : desktop;
        assert.equal((await loser("review", 1)).preference.version, 2);
        const reopened = await start("desktop");
        assert.equal((await reopened("deferred", 3)).preference.version, 4);
        assert.equal((await reopened("blocked")).ok, true);
        const lock = new DatabaseSync(join(directory, "ledger.json.lock.sqlite"));
        try {
            lock.exec("BEGIN IMMEDIATE");
            assert.match((await reopened("review", 2)).error, /locked/);
        } finally {
            lock.close();
        }
        assert.equal((await reopened("review", 2)).preference.version, 3);
        const other = await start("official", "second");
        assert.equal((await other("review")).ok, true);
        assert.equal((await other("blocked", 1)).preference.version, 2);
    });
}
