import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
    cloudArchiveSelection,
    cloudWriteRetryDelayMs,
} from "../dist/extensions/desktop/cloud-mutation.js";
import { cloudCatalogueStore } from "../dist/runtime/board/authority/cloud-catalog-store.js";
import { cloudWriteOwner } from "../dist/runtime/board/authority/cloud-write-owner.js";
import { cloudWriteStore } from "../dist/runtime/board/authority/cloud-write-store.js";
import { createBoardAuthority } from "../dist/runtime/board/authority/ports/host.js";
import { saveCloudWorkspace } from "../dist/runtime/board/authority/storage.js";
import { workspace } from "./session-directory.mjs";

const owner = workspace("test");
const { accountScope } = owner;
const issued = 1_800_000;
const current = issued + 1000;
function historyRunner(directory, row) {
    return async (options = {}) => {
        const { cloud } = createBoardAuthority(
            directory,
            "official",
            undefined,
            options.start ?? current,
        );
        const execute = async (script) => {
            const payload = JSON.parse(
                script.split("\nreturn enhancerDesktopWorld.desktopWorld(").at(-1).slice(0, -6),
            );
            if (payload.kind === "context") return owner;
            assert.equal(payload.action, "sync-page");
            const page = payload.page;
            if (page.archived) options.midway?.();
            const rows = (options.rows ?? [row]).filter(
                (x) => page.kind === "history" && x.archived === page.archived,
            );
            return {
                rows,
                projects: [],
                conflicts: [],
                skipped: 0,
                next: null,
                finishedArchives: options.finished,
            };
        };
        await cloud.synchronize({ accountScope, mode: "start" }, execute, {});
        await new Promise((resolve) => setImmediate(resolve));
    };
}

function fixture(t, archived = true, legacy = true) {
    t.mock.timers.enable({ apis: ["Date"], now: issued + 86_400_000 });
    const directory = mkdtempSync(join(tmpdir(), "cloud-reconcile-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    saveCloudWorkspace(directory, accountScope, true);
    const id = crypto.randomUUID();
    const row = {
        id,
        origin: "tpp",
        title: "Work",
        updatedAt: 20,
        createdAt: 10,
        projectId: null,
        archived: !archived,
    };
    const catalogue = cloudCatalogueStore(directory);
    catalogue.merge(accountScope, { checkedAt: issued, conversations: [row], projects: [] });
    const storage = cloudWriteStore(directory);
    const write = {
        id,
        receipt: crypto.randomUUID(),
        retryAt: issued + cloudWriteRetryDelayMs,
        ...(!legacy && { archive: { generation: crypto.randomUUID(), origin: row.origin } }),
        change: {
            kind: "archive",
            archived,
            updatedAt: 20,
            ...(archived && { turn: cloudArchiveSelection(row, 0) }),
        },
    };
    assert(storage.replace(accountScope, id, null, write));
    const pending = () => storage.read(accountScope);
    const saved = () => catalogue.snapshot(accountScope).conversations[0];
    const run = historyRunner(directory, row);
    return { directory, row, write, pending, saved, run, storage, catalogue };
}

for (const archived of [true, false]) {
    const operation = archived ? "archive" : "restore";
    test(`explicit history settles a legacy ${operation} superseded across official app launches`, async (t) => {
        const { run, write, pending, saved, row } = fixture(t, archived);
        await run({ start: issued - 10 });
        assert.deepEqual(
            pending(),
            [write],
            "a day of elapsed time cannot retire a still-open native operation",
        );
        await run();
        assert.deepEqual(pending(), []);
        assert.equal(saved().archived, row.archived);
    });
    test(`the current app needs matching completion before accepting a contrary ${operation} result`, async (t) => {
        const { run, write, pending, saved, row } = fixture(t, archived, false);
        await run({ start: issued - 10, finished: [crypto.randomUUID()] });
        assert.deepEqual(pending(), [write]);
        await run({ start: issued - 10, finished: [write.receipt] });
        assert.deepEqual(pending(), []);
        assert.equal(saved().archived, row.archived);
    });
    test(`an explicit page can confirm a lost ${operation} result absent from the local window`, async (t) => {
        const { run, pending, saved, row } = fixture(t, archived);
        await run({ rows: [{ ...row, archived }] });
        assert.deepEqual(pending(), []);
        assert.equal(saved().archived, archived);
    });
}
for (const problem of [
    "absent",
    "overlap",
    "older",
    "origin",
    "permission",
    "active",
    "replaced",
]) {
    test(`explicit archive reconciliation retains an uncertain receipt when evidence is ${problem}`, async (t) => {
        const { run, write, pending, row, storage } = fixture(t);
        const cases = {
            absent: [],
            overlap: [row, { ...row, archived: true }],
            older: [{ ...row, updatedAt: 10 }],
            origin: [{ ...row, origin: null }],
            permission: [{ ...row, nativeReadOnly: true }],
        };
        const next = { ...write, receipt: crypto.randomUUID() };
        const active = { ...write, writer: cloudWriteOwner() };
        if (problem === "active") assert(storage.replace(accountScope, row.id, write, active));
        await run({
            rows: cases[problem],
            midway() {
                if (problem === "active")
                    assert(storage.replace(accountScope, row.id, active, write));
                if (problem === "replaced")
                    assert(storage.replace(accountScope, row.id, write, next));
            },
        });
        assert.deepEqual(pending(), [problem === "replaced" ? next : write]);
    });
}

test("a late archive page cannot reverse explicit reconciliation at the same conversation time", async (t) => {
    const { run, catalogue, row, pending, saved } = fixture(t);
    await run();
    assert.deepEqual(pending(), []);
    t.mock.timers.tick(1234);
    const archived = { ...row, archived: true };
    catalogue.merge(accountScope, {
        checkedAt: Date.now(),
        conversations: [archived],
        projects: [],
    });
    assert.equal(saved().archived, false);
    await run({ rows: [archived] });
    assert.equal(saved().archived, true);
});

test("a stale passive archive cannot replace the receipt of a later restore", (t) => {
    const { catalogue, row, saved } = fixture(t, false);
    const restored = { ...row, archived: false };
    catalogue.confirm(accountScope, row.id, restored, {
        kind: "archive",
        archived: false,
        updatedAt: 20,
    });
    t.mock.timers.tick(1234);
    catalogue.merge(accountScope, { checkedAt: Date.now(), conversations: [row], projects: [] });
    assert.equal(saved().archived, false);
    catalogue.merge(accountScope, {
        checkedAt: Date.now(),
        conversations: [{ ...row, updatedAt: 21 }],
        projects: [],
    });
    assert.equal(saved().archived, true);
});

test("an archive intent with a missing origin cannot use a Work receipt for the same ID", async (t) => {
    const { directory, row, write, pending, storage } = fixture(t);
    const unverified = {
        ...write,
        change: { ...write.change, turn: cloudArchiveSelection({ ...row, origin: null }, 0) },
    };
    assert(storage.replace(accountScope, row.id, write, unverified));
    const { cloud } = createBoardAuthority(directory, "official");
    await cloud.desktop(
        { ...owner, kind: "cloud", action: "read", id: row.id },
        async () => ({ ...row, archived: true }),
        {},
    );
    assert.deepEqual(pending(), [unverified]);
});

function localMiss(t, archived, start = current) {
    const scene = fixture(t, archived);
    const { cloud } = createBoardAuthority(scene.directory, "official", undefined, start);
    const document = {};
    const request = {
        ...owner,
        kind: "cloud",
        action: "read",
        id: scene.row.id,
        archiveVisit: crypto.randomUUID(),
    };
    const queries = [];
    async function read(response, input = request) {
        const execute = async (script) => {
            const command = JSON.parse(
                script.split("\nreturn enhancerDesktopWorld.desktopWorld(").at(-1).slice(0, -6),
            );
            if (command.action === "read") throw Error("local row unavailable");
            queries.push(command);
            return response;
        };
        await assert.rejects(cloud.desktop(input, execute, document), /local row unavailable/);
        await new Promise((resolve) => setImmediate(resolve));
    }
    return { ...scene, read, queries, request };
}

for (const archived of [true, false]) {
    test(`missing local entry triggers a targeted archived=${archived} read without another write`, async (t) => {
        const { read, queries, write, row, pending, saved } = localMiss(t, archived);
        await read({ row: { ...row, archived }, receipt: write.receipt });
        assert.deepEqual(
            queries.map((q) => [q.action, q.id, q.receipt]),
            [["archive-fact", row.id, write.receipt]],
        );
        assert.deepEqual(pending(), []);
        assert.equal(saved().archived, archived);
    });
}

test("contrary detail needs completion before the read or a later client launch", async (t) => {
    const { read, row, write, pending, queries } = localMiss(t, true, issued - 1);
    const result = { row, receipt: write.receipt };
    await read(result);
    await read(result);
    assert.equal(queries.length, 1);
    assert.deepEqual(pending(), [write]);
    t.mock.timers.tick(60_000);
    await read({ ...result, finished: true });
    assert.deepEqual(pending(), []);
});

test("a verified restart permits a contrary archive result without a directory hit", async (t) => {
    const { read, row, write, pending, saved } = localMiss(t, false);
    await read({ row, receipt: write.receipt });
    assert.deepEqual(pending(), []);
    assert.equal(saved().archiveConfirmedAt, undefined);
});

test("targeted readbacks exclude ordinary reads and stop after bounded retries", async (t) => {
    const { read, request, queries, write, pending, row } = localMiss(t);
    const { archiveVisit: _, ...ordinary } = request;
    await read(null, ordinary);
    assert.equal(queries.length, 0);
    for (const reply of [
        { row, receipt: crypto.randomUUID() },
        { row: { ...row, id: crypto.randomUUID() }, receipt: write.receipt },
        { row: { ...row, nativeReadOnly: true }, receipt: write.receipt },
        { row, receipt: write.receipt },
    ]) {
        t.mock.timers.tick(600_000);
        await read(reply);
    }
    assert.equal(queries.length, 3);
    assert.deepEqual(pending(), [write]);
});

for (const replace of [true, false]) {
    test(`late detail cannot overwrite a newer ${replace ? "attempt" : "catalogue row"}`, async (t) => {
        const { read, row, write, pending, saved, storage, catalogue } = localMiss(t);
        const delayed = Promise.withResolvers();
        await read(delayed.promise);
        const newer = replace ? { ...write, receipt: crypto.randomUUID() } : write;
        if (replace) assert(storage.replace(accountScope, row.id, write, newer));
        else
            catalogue.merge(accountScope, {
                checkedAt: Date.now(),
                conversations: [{ ...row, title: "newer", updatedAt: 21 }],
                projects: [],
            });
        delayed.resolve({ row: { ...row, archived: true }, receipt: write.receipt });
        await new Promise((resolve) => setImmediate(resolve));
        assert.deepEqual(pending(), [newer]);
        assert.equal(saved().archived, false);
        assert.equal(saved().title, replace ? row.title : "newer");
    });
}
