import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cloudRouteMarkers } from "../../dist/extensions/desktop/cloud.js";
import { historyRequestMarkers } from "../../dist/extensions/desktop/cloud-history.js";
import { nativeCloudMarkers } from "../../dist/extensions/desktop/cloud-native-actions.js";
import { desktopWorldSource } from "../../dist/extensions/desktop/world-source.js";
import { linuxProcess } from "../../dist/installer/official/linux-process.js";
import { connect, model, seedIdentity, targets, until } from "./composer/native-composer-cdp.mjs";

function registerWindow() {
    const pid = Number(process.env.APP_PID);
    const { binary, group, created } = linuxProcess(pid);
    const directory = join(process.env.XDG_DATA_HOME, "codex-enhancer/official/state/official");
    mkdirSync(directory, { recursive: true });
    const receipt = {
        appDir: "/usr/lib/chatgpt",
        binary,
        group,
        created,
        pid,
        dataDir: process.env.CODEX_ELECTRON_USER_DATA_PATH,
        startedAt: new Date().toISOString(),
    };
    writeFileSync(join(directory, "launch.json"), JSON.stringify(receipt), { flag: "wx" });
}

function probe() {
    return JSON.parse(
        execFileSync(process.execPath, ["dist/bin/codex-enhancer.js", "official", "probe"], {
            encoding: "utf8",
            timeout: 30000,
        }),
    );
}

async function inspectWindow() {
    const entry = document.querySelector('script[type=module][src*="/assets/348410."]');
    const loader = (await import(entry.src)).__webpack_require__;
    const scope = loader("iDH4").lv().scope;
    const catalog = loader("GaA7").appServices.localThreadCatalog;
    const status = await catalog.readStatus();
    const page = await catalog.readPage({
        hostId: "local",
        limit: 100,
        sortKey: "updated_at",
        sourceHistory: false,
    });
    const cache = scope.queryClient.getQueryCache();
    const fetches = [];
    const stop = cache.subscribe((event) => {
        const key = event.query?.queryKey?.[0];
        if (event.action?.type === "fetch" && typeof key === "string" && key.startsWith("chatgpt-"))
            fetches.push(key);
    });
    window.cloudProbeFixture = { client: scope.queryClient, fetches, stop, loader, catalog };
    return {
        localPage: Array.isArray(page.entries),
        cursor: "nextCursor" in page,
        hosts: Array.isArray(status.hosts),
    };
}

function seedCache(accountId) {
    const { client } = window.cloudProbeFixture;
    const id = "00000000-0000-4000-8000-000000000004";
    const page = { items: [{ id }], offset: 0, limit: 20, total: 21 };
    client.setQueryData(["chatgpt-archived-conversations", 20, true, accountId], {
        pages: [{ page, nextOffset: 20 }],
        pageParams: [0],
    });
    client.setQueryData(["chatgpt-project-conversations", "g-p-one", 50, "project"], {
        pages: [{ items: [{ id }], cursor: null }],
        pageParams: [null],
    });
    client.setQueryData(["chatgpt-conversations", "tpp", 20, true, false], {
        pages: [page],
        pageParams: [0],
    });
}

function seedDirectory({ account, markers, routes, id }) {
    const { client, loader, catalog } = window.cloudProbeFixture;
    const matches = Object.entries(loader.m).filter(([, factory]) =>
        markers.every((marker) => factory.toString().includes(marker)),
    );
    const methods = matches.length === 1 ? loader(matches[0][0]) : {};
    const hostId = `chatgpt:${account.accountId}:${account.userId}`;
    const entries = [
        {
            hostId,
            sourceKind: "chatgpt",
            threadId: id,
            displayTitle: "Test Work",
            sourceUpdatedAt: 20,
            conversationOrigin: "tpp",
        },
    ];
    const chat = { ...entries[0], threadId: crypto.randomUUID(), conversationOrigin: null };
    const added = { ...chat, threadId: crypto.randomUUID() };
    const service = loader("GaA7").appServices;
    const fixture = Object.create(catalog, {
        readStatus: { value: async () => ({ hosts: [{ hostId, revision: 1, isComplete: true }] }) },
        readPage: {
            value: async (input) => {
                if (input.sourceHistory !== false || input.hostId !== hostId)
                    throw Error("unexpected catalog access");
                if (!input.cursor) return { entries: [...entries, chat], nextCursor: "second" };
                if (input.cursor !== "second") throw Error("invalid test cursor");
                const mode = window.cloudProbeFixture.mode;
                const overlap =
                    mode === "conflict" ? { ...chat, conversationOrigin: "tpp" } : entries[0];
                return {
                    entries: [overlap, added],
                    nextCursor: mode === "repeat" ? "second" : null,
                };
            },
        },
    });
    Object.defineProperty(service, "localThreadCatalog", { value: fixture, configurable: true });
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
    client.setQueryData(["chatgpt-conversation", id], {
        conversation_id: id,
        conversation_origin: "tpp",
        is_archived: false,
        update_time: 20,
        current_node: "reply",
        mapping: {
            prompt: {
                parent: null,
                message: {
                    id: "00000000-0000-4000-8000-000000000007",
                    author: { role: "user" },
                    create_time: 10,
                },
            },
            reply: {
                parent: "prompt",
                message: {
                    id: "reply",
                    author: { role: "assistant" },
                    status: "finished_successfully",
                    end_turn: true,
                    content: { parts: ["fixture-only text"] },
                    update_time: 20,
                },
            },
        },
    });
    const route = Object.entries(loader.m).filter(([, factory]) =>
        routes.every((marker) => factory.toString().includes(marker)),
    );
    const path = route.length === 1 ? loader(route[0][0]).mv : undefined;
    return {
        actions: ["Nw", "tx", "iG"].every((name) => typeof methods[name] === "function"),
        route:
            typeof path === "function" &&
            path(id, {}) === `/c/${id}` &&
            path(id, { gizmoId: "g-p-one" }) === `/g/g-p-one/c/${id}`,
    };
}

async function verifyHistory(client, read) {
    await client.call((markers) => {
        const { loader } = window.cloudProbeFixture;
        const keys = Object.keys(loader.m).filter((key) =>
            markers.every((part) => loader.m[key].toString().includes(part)),
        );
        if (keys.length !== 1) throw Error("directory request module unavailable");
        const { Request } = loader(keys[0]);
        const original = Request.safeGet;
        const calls = [];
        if (typeof original !== "function") throw Error("missing safeGet");
        window.cloudProbeFixture.restoreHistory = () => {
            Request.safeGet = original;
            return calls;
        };
        Request.safeGet = async (path, { parameters, assertRequestCurrent, signal }) => {
            assertRequestCurrent();
            signal.throwIfAborted();
            calls.push(path);
            if (parameters.query.expand === false)
                return { items: [], offset: 0, limit: 100, total: 0 };
            return { items: [], cursor: null };
        };
    }, historyRequestMarkers);
    try {
        for (const page of [
            { kind: "history", archived: false, offset: 0 },
            { kind: "history", archived: true, offset: 0 },
            { kind: "projects", cursor: null },
            { kind: "project", projectId: "g-p-test", cursor: null },
        ]) {
            const result = await read({ action: "sync-page", page, run: crypto.randomUUID() });
            assert.deepEqual(result.rows, []);
            assert.equal(result.next, null);
        }
    } finally {
        const calls = await client.evaluate("window.cloudProbeFixture.restoreHistory()");
        assert.deepEqual(calls, [
            "/conversations",
            "/conversations",
            "/gizmos/snorlax/sidebar",
            "/gizmos/{gizmo_id}/conversations",
        ]);
    }
    return 4;
}

async function verifyClientData(client, account) {
    const id = "00000000-0000-4000-8000-000000000006";
    const native = await client.call(seedDirectory, {
        account,
        markers: nativeCloudMarkers,
        routes: cloudRouteMarkers,
        id,
    });
    const read = (command) =>
        client.evaluate(desktopWorldSource({ kind: "cloud", ...account, ...command }));
    const directory = await read({ action: "client-directory" });
    assert.equal(directory.coverage, "local");
    assert.equal(directory.conversations[0]?.activity?.phase?.state, "review");
    assert(!JSON.stringify(directory).includes("fixture-only text"));
    const row = await read({ action: "read", id, expectedOrigin: "tpp" });
    assert.equal(row.id, id);
    const historyRequests = await verifyHistory(client, read);
    const simulated = await verifyPages(client, read, directory, id);
    const watch = crypto.randomUUID();
    await client.call((watch) => {
        window.cloudUpdates = 0;
        window.addEventListener(watch, () => window.cloudUpdates++);
    }, watch);
    for (let i = 0; i < 3; i++) await read({ action: "client-directory", watch });
    await client.call(
        (id) =>
            window.cloudProbeFixture.client.removeQueries({
                queryKey: ["chatgpt-conversation", id],
            }),
        id,
    );
    await until(() => client.evaluate("window.cloudUpdates > 0"), "passive invalidation");
    const updates = await client.evaluate("window.cloudUpdates");
    assert.equal(updates, 1);
    await client.call((watch) => window.dispatchEvent(new Event(`${watch}:stop`)), watch);
    const summary = await read({ action: "read", id });
    assert.equal(summary.activity, undefined);
    await client.evaluate('Object.defineProperty(navigator,"onLine",{value:false})');
    const offline = await read({ action: "client-directory" });
    assert.equal(offline.coverage, "offline");
    assert.deepEqual(offline.conversations, []);
    assert.deepEqual(native, { actions: true, route: true });
    return { ...native, simulated, historyRequests, updates };
}

async function verifyPages(client, read, directory, id) {
    const ids = directory.conversations.map((row) => row.id);
    assert.deepEqual(directory.issues, []);
    assert.equal(ids.length, 3);
    assert.equal(new Set(ids).size, 3);
    await assert.rejects(read({ action: "read", id, expectedOrigin: null }), /来源/);
    await client.evaluate('window.cloudProbeFixture.mode = "conflict"');
    const conflict = await read({ action: "client-directory" });
    assert.deepEqual(conflict.conflicts, [ids[1]]);
    assert.deepEqual(
        conflict.conversations.map((row) => row.id),
        [id, ids[2]],
    );
    assert.match(conflict.issues.join(), /冲突/);
    await client.evaluate('window.cloudProbeFixture.mode = "repeat"');
    const partial = await read({ action: "client-directory" });
    assert.deepEqual(
        partial.conversations.map((row) => row.id),
        ids,
    );
    assert.match(partial.issues.join(), /游标/);
    await client.evaluate("delete window.cloudProbeFixture.mode");
    return {
        overlap: ids.length,
        unaffected: conflict.conversations.length,
        repeatedCursor: partial.conversations.length,
    };
}

async function run(client) {
    const account = await seedIdentity(client);
    const local = await client.call(inspectWindow);
    assert.deepEqual(local, { localPage: true, cursor: true, hosts: true });
    const cold = probe();
    assert.equal(cold.directory.state, "not-attached");
    assert.equal(cold.cache.work.queries, 1);
    assert.equal(cold.cache.chat.queries, 1);
    assert.equal(cold.cache.archive.queries, 0);
    assert.equal(cold.cache.chat.pending, 1);
    assert.equal(cold.cache.work.pending, 1);
    assert.equal(cold.cache.projects.pending, 1);
    assert.equal(cold.cache.observable, true);
    await client.call(seedCache, account.accountId);
    const warm = probe();
    assert.equal(warm.cloudCoverage, "unknown");
    assert.equal(warm.cache.archive.rows, 1);
    assert.equal(warm.cache.work.more, 1);
    assert.equal(warm.cache.projectThreads.rows, 1);
    const native = await verifyClientData(client, account);
    const fetches = await client.evaluate(
        "window.cloudProbeFixture.stop(); window.cloudProbeFixture.fetches",
    );
    assert.deepEqual(fetches, []);
    await client.evaluate("window.restoreAcceptanceAccount()");
    const oldRequest = desktopWorldSource({ kind: "cloud", action: "client-probe", ...account });
    await assert.rejects(client.evaluate(oldRequest), /account retired|sign-in is required/i);
    console.log(JSON.stringify({ local, cold, warm, native, fetches, retiredRejected: true }));
}

registerWindow();
const client = connect(await until(async () => (await targets())[0], "app"));
try {
    await run(client);
} finally {
    client.close();
    model.close();
}
