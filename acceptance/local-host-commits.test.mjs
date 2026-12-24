import assert from "node:assert/strict";
import { execFile, fork } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { accountKey, createDesktopConnection } from "../dist/extensions/desktop/connection.js";
import { sha256Hex } from "../dist/extensions/encoding.js";
import { emptyLedger } from "../dist/extensions/ledger.js";
import { createBoardService } from "../dist/extensions/service.js";
import { defaults } from "../dist/extensions/settings.js";

const owner = { accountId: "account", userId: "user", sections: [] };
const scope = await sha256Hex(accountKey(owner));
const thread = {
    id: "00000000-0000-4000-8000-000000000011",
    name: "[待审阅]【进行中】 User-owned title",
    cwd: "/fixture",
    source: "vscode",
    status: { type: "notLoaded" },
    createdAt: 1,
    updatedAt: 1,
    turns: [],
    projectId: null,
    section: null,
    ephemeral: false,
};
const execute = promisify(execFile);
const revision = (version) => `${thread.id}.${version}.json`;

async function prepare(context) {
    const home = await mkdtemp(join(tmpdir(), "enhancer-host-commit-"));
    context.after(() => rm(home, { recursive: true, force: true }));
    const directory = join(home, `enhancer-tasks-v2-${scope}`);
    await mkdir(directory);
    await writeFile(join(directory, "identity"), crypto.randomUUID());
    const legacy = JSON.stringify({
        record: { version: 1, inputVersion: 0, note: "before", title: {} },
        operation: crypto.randomUUID(),
        confirmedAt: 1,
    });
    await writeFile(join(directory, revision(1)), legacy);
    return { home, directory, legacy };
}

async function native(method, params, publish) {
    const { path, command, cwd } = params;
    switch (method) {
        case "thread/list":
            return { data: params.archived ? [] : [thread], nextCursor: null };
        case "thread/turns/list":
            return { data: [{ id: "closed", status: "completed", items: [] }], nextCursor: null };
        case "thread/loaded/list":
        case "project/list":
            return { data: [], nextCursor: null };
        case "thread/read":
            return { thread };
        case "fs/watch":
        case "fs/unwatch":
            return {};
        case "fs/readDirectory":
            return {
                entries: (await readdir(path, { withFileTypes: true })).map((entry) => ({
                    fileName: entry.name,
                    isFile: entry.isFile(),
                })),
            };
        case "fs/readFile":
            return { dataBase64: await readFile(path, "base64") };
        case "fs/writeFile":
            await writeFile(path, params.dataBase64, "base64");
            return {};
        case "fs/remove":
            await rm(path, { force: true });
            return {};
        case "command/exec": {
            const run = () =>
                execute(command[0], command.slice(1), { cwd }).then(
                    () => ({ exitCode: 0 }),
                    (error) => ({ exitCode: error.code, stderr: error.stderr }),
                );
            return command.at(-1) === revision(2) ? publish(run, join(cwd, command.at(-2))) : run();
        }
        default:
            assert.fail(method);
    }
}

function board(home, publish) {
    globalThis.window = globalThis;
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: ["local"] }),
        async sidebar({ kind }) {
            if (kind === "context") return owner;
            if (kind === "data-home") return home;
            if (kind === "local-project-memberships") return {};
            if (kind === "side-chat-links") return { kind: "available", links: [] };
            assert.fail(kind);
        },
        async send({ hostId, request: { id, method, params } }) {
            const message = await native(method, params, publish).then(
                (result) => ({ id, result }),
                (error) => ({ id, error: { message: error.message } }),
            );
            desktop.receive({ type: "mcp-response", hostId, message });
        },
    });
    return createBoardService(desktop, {
        load: async () => ({ records: {}, legacyCachedCards: [] }),
        loadLedger: async () => emptyLedger(),
        settings: async () => ({ ...defaults, taskState: "host" }),
        authority() {},
        proof() {},
    });
}

async function worker(home, note, crash) {
    let published = 0;
    const service = board(home, async (run) => {
        process.send({ ready: edit });
        await once(process, "message");
        const result = await run();
        if (crash && result.exitCode === 0) process.exit(17);
        if (result.exitCode === 0) published++;
        return result;
    });
    await service.refresh();
    const [card] = service.snapshot().sessions;
    assert.equal(card.version, 1);
    assert.equal(card.accountScope, scope);
    const edit = deferral(card, note);
    const outcome = await service.request("/api/state", edit).then(
        () => "committed",
        (error) => error.name,
    );
    await service.refresh();
    const [current] = service.snapshot().sessions;
    process.send({ outcome, published, edit, current });
}

function deferral({ id, version, inputVersion, sectionVersion }, note) {
    return {
        id,
        version,
        inputVersion,
        sectionVersion,
        intent: "defer",
        note,
        deferReason: note,
    };
}

async function race(context, home) {
    const children = ["first", "second"].map((note) =>
        fork(import.meta.filename, ["--worker", home, note], { timeout: 15000 }),
    );
    context.after(() => {
        for (const child of children) child.kill();
    });
    const exited = children.map((child) => once(child, "exit"));
    const results = children.map(async (child, index) => {
        const messages = [];
        child.on("message", (message) => {
            if (message.ready) {
                child.ready = true;
                if (children.every((peer) => peer.ready))
                    for (const peer of children) peer.send("go");
            } else messages.push(message);
        });
        assert.deepEqual(await exited[index], [0, null]);
        assert.equal(messages.length, 1);
        return messages[0];
    });
    return Promise.all(results);
}

if (process.argv[2] === "--worker") {
    await worker(process.argv[3], process.argv[4], process.argv[5] === "crash");
} else {
    test("two local services race from the same legacy revision and read back one decision", async (context) => {
        const { home, directory, legacy } = await prepare(context);
        const results = await race(context, home);
        const winner = results.find(({ outcome }) => outcome === "committed");
        assert.ok(winner);
        assert.equal(results.find((result) => result !== winner).outcome, "TaskConflict");
        assert.equal(
            results.reduce((sum, result) => sum + result.published, 0),
            1,
        );
        assert.equal(await readFile(join(directory, revision(1)), "utf8"), legacy);
        const { schemaVersion, session: record } = JSON.parse(
            await readFile(join(directory, revision(2)), "utf8"),
        );
        assert.equal(schemaVersion, 2);
        assert.equal(record.execution.termination, "completed");
        assert.equal(Object.hasOwn(record, "title"), false);
        assert.equal(record.decision, "defer");
        assert.equal(record.note, winner.edit.note);
        assert.equal(record.deferred.reason, winner.edit.deferReason);
        assert.deepEqual((await readdir(directory)).sort(), [revision(1), revision(2), "identity"]);
        for (const { current } of results) {
            assert.equal(current.note, winner.edit.note);
            assert.equal(current.state, "deferred");
            assert.equal(current.version, 2);
            assert.equal(current.title, thread.name);
        }
    });

    test("a crash after publication allows only readback of the original edit across visits", async (context) => {
        const { home, directory } = await prepare(context);
        const child = fork(import.meta.filename, ["--worker", home, "original", "crash"], {
            timeout: 15000,
        });
        const exited = once(child, "exit");
        const [{ ready: edit }] = await once(child, "message");
        child.send("go");
        assert.deepEqual(await exited, [17, null]);
        const saved = await readFile(join(directory, revision(2)), "utf8");
        const filesAfterCrash = await readdir(directory);
        let attempts = 0;
        const service = board(home, (run) => {
            attempts++;
            return run();
        });
        await service.refresh();
        const replay = () => service.request("/api/state", edit);
        const { session } = await replay();
        assert.equal(session.version, 2);
        assert.equal(session.note, "original");
        assert.notEqual(session.sectionVersion, edit.sectionVersion);
        await assert.rejects(
            service.request("/api/state", { ...edit, note: "substitution" }),
            /更新/,
        );
        await service.update(deferral(session, "new decision"));
        const later = await replay();
        assert.equal(later.session.note, "new decision");
        assert.equal(later.session.version, 3);
        assert.equal(attempts, 0);
        assert.equal(await readFile(join(directory, revision(2)), "utf8"), saved);
        assert.deepEqual(
            (await readdir(directory)).sort(),
            [...filesAfterCrash, revision(3)].sort(),
        );
    });

    test("an unsent retry retains its operation and concurrent duplicates share the confirmed result", async (context) => {
        const { home, directory } = await prepare(context);
        const operations = [];
        let published = 0;
        const service = board(home, async (run, draft) => {
            operations.push(JSON.parse(await readFile(draft, "utf8")).operation);
            if (operations.length === 1) throw new Error("request lost");
            if ((await run()).exitCode === 0) published++;
            throw new Error("receipt lost");
        });
        await service.refresh();
        const edit = deferral(service.snapshot().sessions[0], "one change");
        const save = () => service.request("/api/state", { ...edit });
        await assert.rejects(save(), /request lost/);
        const results = await Promise.allSettled([save(), save()]);
        assert.equal(operations.length, 2);
        assert.equal(operations[0], operations[1]);
        assert.equal(published, 1);
        const receipt = JSON.parse(await readFile(join(directory, revision(2)), "utf8"));
        assert.equal(receipt.operation, operations[0]);
        assert.deepEqual(
            results.map((result) => result.value?.session.version),
            [2, 2],
        );
        assert.equal((await save()).session.version, 2);
        assert.equal(operations.length, 2);
    });

    test("a lost receipt cannot be confirmed through a replaced ledger", async (context) => {
        const { home, directory } = await prepare(context);
        const service = board(home, async (run) => {
            assert.equal((await run()).exitCode, 0);
            await writeFile(join(directory, "identity"), crypto.randomUUID());
            throw new Error("lost receipt");
        });
        await service.refresh();
        const edit = deferral(service.snapshot().sessions[0], "original");
        await assert.rejects(service.update(edit), /账本归属已变更/);
        assert.equal(
            JSON.parse(await readFile(join(directory, revision(2)), "utf8")).session.note,
            "original",
        );
    });

    test("readback rejects a changed copy of a confirmed revision even with its original operation ID", async (context) => {
        const { home, directory } = await prepare(context);
        const service = board(home, (run) => run());
        await service.refresh();
        const edit = deferral(service.snapshot().sessions[0], "original");
        await service.update(edit);
        const path = join(directory, revision(2));
        const saved = JSON.parse(await readFile(path, "utf8"));
        saved.session.note = "substitution";
        await writeFile(path, JSON.stringify(saved));
        await assert.rejects(service.update(edit), /同版本/);
        await service.refresh();
        const active = service.snapshot().sessions.find((card) => card.id === thread.id);
        assert.ok(active?.canOpen);
        assert.equal(active.readOnly, true);
        assert.equal(active.canDefer, false);
        assert.equal(active.canArchive, false);
        assert.notEqual(active.note, "substitution");
        assert.equal(JSON.parse(await readFile(path, "utf8")).session.note, "substitution");
    });

    test("a matching operation ID cannot confirm different decision contents", async (context) => {
        const { home, directory } = await prepare(context);
        const service = board(home, async (run) => {
            const result = await run();
            assert.equal(result.exitCode, 0);
            const path = join(directory, revision(2));
            const saved = JSON.parse(await readFile(path, "utf8"));
            saved.session.note = "changed before receipt";
            await writeFile(path, JSON.stringify(saved));
            return result;
        });
        await service.refresh();
        const edit = deferral(service.snapshot().sessions[0], "original");
        await assert.rejects(service.update(edit), { name: "TaskConflict" });
        const reader = board(home, (run) => run());
        await reader.refresh();
        await assert.rejects(reader.update(edit), { name: "TaskConflict" });
    });
}
