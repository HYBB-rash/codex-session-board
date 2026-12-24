import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { isThreadId } from "../../extensions/desktop/identity.js";
import { cloudIssue } from "../../i18n/wire/cloud.js";
import { cloudCatalogueStore } from "./authority/cloud-catalog-store.js";

const scope = "a".repeat(64);
const ids = ["10000000-0000-4000-8000-000000000000", "20000000-0000-4000-8000-000000000000"];
const change = { kind: "archive", archived: true, updatedAt: 0 } as const;

const worker = `
    const assert = require("node:assert/strict");
    const fs = require("node:fs");
    const { join } = require("node:path");
    const { DatabaseSync } = require("node:sqlite");
    const [directory, scope, id, role] = JSON.parse(process.argv[2]);
    const release = join(directory, "release");
    if (role === "first") {
        const rename = fs.renameSync;
        fs.renameSync = (from, to) => {
            if (to === join(directory, "cloud-catalogues", scope + ".json")) {
                fs.writeFileSync(join(directory, "ready"), "");
                const wait = new Int32Array(new SharedArrayBuffer(4));
                const until = Date.now() + 5000;
                while (!fs.existsSync(release)) {
                    if (Date.now() > until) throw new Error("Second writer did not arrive");
                    Atomics.wait(wait, 0, 0, 5);
                }
            }
            return rename(from, to);
        };
    } else {
        const exec = DatabaseSync.prototype.exec;
        DatabaseSync.prototype.exec = function (sql) {
            if (sql.includes("BEGIN IMMEDIATE")) fs.writeFileSync(release, "");
            return exec.call(this, sql);
        };
    }
    const store = require(process.argv[1]).cloudCatalogueStore(directory);
    assert(store.confirm(scope, id, { id, title: role, archived: true, origin: "tpp" },
        { kind: "archive", archived: true, updatedAt: 0 }));
    if (role === "second") fs.writeFileSync(release, "");
`;

test("cloud catalogue merges overlapping confirmations from separate processes", {
    timeout: 10000,
}, async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "cloud-catalogue-contention-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const run = (role: string, id: string) =>
        promisify(execFile)(process.execPath, [
            "-e",
            worker,
            join(__dirname, "authority", "cloud-catalog-store.js"),
            JSON.stringify([directory, scope, id, role]),
        ]);
    const [first, second] = ids;
    assert(first && second);
    const waiting = run("first", first);
    const ready = async () => {
        const deadline = Date.now() + 4000;
        while (!existsSync(join(directory, "ready")) && Date.now() < deadline) await delay(5);
        assert(existsSync(join(directory, "ready")), "First writer did not reach the file");
    };
    await Promise.race([ready(), waiting]);
    await Promise.all([waiting, run("second", second)]);
    const rows = cloudCatalogueStore(directory).snapshot(scope)?.conversations ?? [];
    assert.deepEqual(rows.map(({ id }) => id).sort(), ids);
    assert(rows.every(({ archiveConfirmedAt }) => archiveConfirmedAt !== undefined));
    assert(rows.every(({ origin }) => origin === "tpp"));
    assert.equal(rows.find((row) => row.id === first)?.title, "first");
    assert.equal(rows.find((row) => row.id === second)?.title, "second");
});

test("the catalogue storage worker preserves confirmations without in-process SQLite", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "cloud-catalogue-worker-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const getBuiltinModule = process.getBuiltinModule.bind(process);
    t.mock.method(process, "getBuiltinModule", (name: string) =>
        name === "node:sqlite" ? undefined : getBuiltinModule(name),
    );
    const store = cloudCatalogueStore(directory);
    const [id] = ids;
    assert(id && isThreadId(id));
    const work = { id, title: id, archived: true, origin: "tpp" };
    assert(store.confirm(scope, id, work, change)?.archiveConfirmedAt);
    const saved = store.snapshot(scope);
    assert.equal(saved?.conversations[0]?.id, id);
    assert.equal(saved?.conversations[0]?.origin, "tpp");
    assert.equal(
        store.confirm(scope, id, work, change)?.archiveConfirmedAt,
        saved?.conversations[0]?.archiveConfirmedAt,
    );
    assert.deepEqual(store.snapshot(scope), saved);
    assert.throws(
        () => store.confirm(scope, id, { ...work, origin: "unsupported" }, change),
        (error: unknown) =>
            error instanceof Error &&
            "status" in error &&
            error.status === 1 &&
            "stderr" in error &&
            String(error.stderr).includes(cloudIssue.originEvidence),
    );
    assert.deepEqual(store.snapshot(scope), saved);
    store.merge(scope, {
        conflicts: [id],
        conversations: [],
        projects: [],
        checkedAt: Date.now() + 1,
    });
    const blocked = store.snapshot(scope);
    assert.deepEqual(blocked?.conflicts, [id]);
    assert.equal(store.confirm(scope, id, work, change), undefined);
    assert.deepEqual(store.snapshot(scope), blocked);
});
