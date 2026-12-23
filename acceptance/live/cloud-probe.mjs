import assert from "node:assert/strict";
import { join } from "node:path";
import { cloudRouteMarkers } from "../../dist/extensions/desktop/cloud.js";
import { historyRequestMarkers } from "../../dist/extensions/desktop/cloud-history.js";
import { nativeCloudMarkers } from "../../dist/extensions/desktop/cloud-native-actions.js";
import { accountKey } from "../../dist/extensions/desktop/identity.js";
import { desktopWorldSource } from "../../dist/extensions/desktop/world-source.js";
import { cloudCatalogueStore } from "../../dist/runtime/board/authority/cloud-catalog-store.js";
import { createHistorySync } from "../../dist/runtime/board/authority/cloud-history-sync.js";
import { cloudWorkspaceScope } from "../../dist/runtime/board/authority/storage.js";
import { cloudFixture } from "./cloud-fixture.mjs";
import {
    connect,
    model,
    seedIdentity,
    seedWindowPlatform,
    targets,
    until,
} from "./composer/native-composer-cdp.mjs";

async function inspectWindow(loader) {
    const host = loader("iDH4");
    const scope = (host.lv ?? host.l)().scope;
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
    const methods = matches.length === 1 ? loader(matches[0][0]) : loader("QmkR");
    const actions = matches.length === 1 ? ["Nw", "tx", "iG"] : [loader.rename ?? "W", "M", "$6"];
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
    const second = { ...entries[0], threadId: crypto.randomUUID(), projectId: "g-p-one" };
    const added = { ...entries[0], threadId: crypto.randomUUID() };
    const service = loader("GaA7").appServices;
    const fixture = Object.create(catalog, {
        readStatus: { value: async () => ({ hosts: [{ hostId, revision: 1, isComplete: true }] }) },
        readPage: {
            value: async (input) => {
                if (input.sourceHistory !== false || input.hostId !== hostId)
                    throw Error("unexpected catalog access");
                if (!input.cursor) return { entries: [...entries, second], nextCursor: "second" };
                if (input.cursor !== "second") throw Error("invalid test cursor");
                const mode = window.cloudProbeFixture.mode;
                const overlap =
                    mode === "conflict" ? { ...second, projectId: "g-p-other" } : entries[0];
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
    const path = route.length === 1 ? loader(route[0][0]).mv : loader("jAnS").m;
    return {
        actions: actions.every((name) => typeof methods[name] === "function"),
        route:
            typeof path === "function" &&
            path(id, {}) === `/c/${id}` &&
            path(id, { gizmoId: "g-p-one" }) === `/g/g-p-one/c/${id}`,
    };
}

function interceptHistory({ markers, account }) {
    const fixture = window.cloudProbeFixture;
    const { loader } = fixture;
    const keys = Object.keys(loader.m).filter((key) =>
        markers.every((part) => loader.m[key].toString().includes(part)),
    );
    if (keys.length !== 1 || typeof loader(keys[0]).Request.safeGet !== "function")
        throw Error("directory request module unavailable");
    const transportModule = loader("VDGE");
    const transport = (transportModule._n ?? transportModule._).getInstance();
    const original = transport.get;
    const calls = [];
    fixture.restoreHistory = () => {
        transport.get = original;
        return calls;
    };
    function row(index, archived) {
        return {
            id: `00000001-0000-4000-8000-${String(index).padStart(12, "0")}`,
            title: `Session ${index}`,
            is_archived: archived,
            conversation_origin: "tpp",
            workspace_id: account.accountId,
        };
    }
    function page({ pathname, searchParams: params }) {
        if (pathname === "/gizmos/snorlax/sidebar")
            return {
                items: [
                    { gizmo: { gizmo: { id: "g-p-test", display: { name: "Test Project" } } } },
                ],
                cursor: null,
            };
        if (pathname === "/gizmos/g-p-test/conversations")
            return { items: [row(163, false)], cursor: null };
        if (pathname !== "/conversations") throw Error("unexpected history endpoint");
        const archived = params.get("is_archived") === "true";
        const offset = Number(params.get("offset"));
        const total = archived ? 1 : 162;
        const items = Array.from({ length: Math.min(total - offset, 100) }, (_, index) =>
            row(archived ? 162 : index + offset, archived),
        );
        if (!archived && offset === 100) {
            items.unshift({ ...row(164, false), id: "bad" });
            items.splice(31, 0, { ...row(165, false), gizmo_id: "bad" });
            items.push(row(166, true));
        }
        return { items, offset, limit: 100, total: archived ? total : total + 3 };
    }
    transport.get = async function (url, headers, signal, current, expected, ...rest) {
        if (
            !current ||
            !signal ||
            expected?.accountId !== account.accountId ||
            expected.userId !== account.userId
        )
            return original.call(this, url, headers, signal, current, expected, ...rest);
        current();
        signal.throwIfAborted();
        calls.push(url);
        if (calls.length === 1) {
            fixture.waiting = true;
            return new Promise((_, reject) =>
                signal.addEventListener(
                    "abort",
                    () => {
                        fixture.aborted = true;
                        reject(signal.reason);
                    },
                    { once: true },
                ),
            );
        }
        if (calls.length === 3) throw Object.assign(Error("429"), { status: 429 });
        return { status: 200, headers: {}, body: page(new URL(url, "https://example.invalid")) };
    };
}

async function verifyHistory(client, read, account) {
    const root = join(process.env.XDG_DATA_HOME, "directory-test");
    const scope = cloudWorkspaceScope(accountKey(account));
    const store = cloudCatalogueStore(root);
    const open = () => createHistorySync(root, store);
    const access = {
        current() {},
        read: (page, run) => read({ action: "sync-page", page, run }),
        stop(run) {
            void read({ action: "stop-sync", run });
        },
    };
    await client.call(interceptHistory, { markers: historyRequestMarkers, account });
    const start = performance.now();
    try {
        const first = open();
        const run = first.run(scope, "start", access);
        await until(() => client.evaluate("window.cloudProbeFixture.waiting"), "first page");
        first.stop(scope);
        await run;
        assert.equal(await client.evaluate("window.cloudProbeFixture.aborted"), true);
        assert.equal(first.progress(scope).count, 0);
        await first.run(scope, "resume", access);
        assert.match(first.progress(scope).message, /限流/);
        assert.equal(store.snapshot(scope).conversations.length, 100);
        const resumed = open();
        await resumed.run(scope, "resume", access);
        const progress = resumed.progress(scope);
        assert.equal(progress.state, "read", progress.message);
        assert.equal(progress.count, 164);
        assert.match(progress.message, /跳过 3 条/);
        const recovered = cloudCatalogueStore(root).snapshot(scope);
        assert.equal(recovered.conversations.length, 164);
        assert.equal(recovered.conflicts.length, 2);
        assert.equal(progress.requests, 7);
        const { conversations } = store.snapshot(scope);
        assert.equal(conversations.filter((row) => row.archived).length, 1);
        assert.equal(conversations.filter((row) => row.projectId === "g-p-test").length, 1);
        return {
            requests: progress.requests,
            count: progress.count,
            malformed: 3,
            recovered: recovered.conversations.length,
            aborted: 1,
            limited: 1,
            ms: Math.round(performance.now() - start),
        };
    } finally {
        const calls = await client.evaluate("window.cloudProbeFixture.restoreHistory()");
        const history = (offset, archive) =>
            `/conversations?limit=100&offset=${offset}&order=updated&is_archived=${archive}&hide_snorlax=false&expand=false`;
        assert.deepEqual(calls, [
            history(0, false),
            history(0, false),
            history(100, false),
            history(100, false),
            history(0, true),
            "/gizmos/snorlax/sidebar?conversations_per_gizmo=0&limit=50&owned_only=false",
            "/gizmos/g-p-test/conversations?limit=50&owned_only=false",
        ]);
    }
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
    const history = await verifyHistory(client, read, account);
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
    return { ...native, simulated, history, updates };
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
    const unaffected = conflict.conversations.filter((row) => !conflict.conflicts.includes(row.id));
    assert.deepEqual(
        unaffected.map((row) => row.id),
        [id, ids[2]],
    );
    await assert.rejects(read({ action: "read", id: ids[1], expectedOrigin: "tpp" }), /等待客户端/);
    for (const row of unaffected)
        assert.equal(
            (await read({ action: "read", id: row.id, expectedOrigin: "tpp" })).id,
            row.id,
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
        unaffected: unaffected.length,
        repeatedCursor: partial.conversations.length,
    };
}

async function run(client) {
    const account = await seedIdentity(client);
    await seedWindowPlatform(client);
    const local = await client.evaluate(cloudFixture(inspectWindow));
    assert.deepEqual(local, { localPage: true, cursor: true, hosts: true });
    const probe = () =>
        client.evaluate(desktopWorldSource({ kind: "cloud", action: "client-probe", ...account }));
    const cold = await probe();
    assert.equal(cold.directory.state, "not-attached");
    assert.equal(cold.cache.work.queries, 1);
    assert.equal(cold.cache.archive.queries, 0);
    assert.equal(cold.cache.work.pending, 1);
    assert.equal(cold.cache.projects.pending, 1);
    assert.equal(cold.cache.observable, true);
    await client.call(seedCache, account.accountId);
    const warm = await probe();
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

const client = connect(await until(async () => (await targets())[0], "app"));
try {
    await run(client);
} finally {
    client.close();
    model.close();
}
