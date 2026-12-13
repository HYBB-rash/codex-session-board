import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCloudRequest } from "./cloud.js";
import { type ClientEntry, readClientCatalog } from "./cloud-client-catalog.js";
import { type ClientCatalog, probeCloudClient } from "./cloud-client-probe.js";

const account = { accountId: "account", userId: "user" };
const hostId = "chatgpt:account:user";
const threadId = "00000000-0000-4000-8000-000000000001";
const row = { hostId, threadId, sourceKind: "chatgpt", conversationOrigin: "tpp" };
const route = () => `/g/g-p-one/c/${threadId}`;
const status = (revision = 1) => ({ hosts: [{ hostId, isComplete: true, revision }] });
const current = () => {};

test("only the current account's local pages are counted without source recovery", async () => {
    const calls: unknown[] = [];
    const chat = { ...row, threadId: threadId.replace(/1$/, "2"), conversationOrigin: null };
    const catalog = {
        readStatus: async () => status(),
        async readPage(input) {
            calls.push(input);
            return input.cursor
                ? { entries: [chat], nextCursor: null }
                : { entries: [row], nextCursor: "next" };
        },
    } satisfies ClientCatalog;
    const result = await probeCloudClient({}, catalog, account, current, route);
    const expected = { hostId, limit: 100, sortKey: "updated_at", sourceHistory: false };
    assert.deepEqual(calls, [expected, { ...expected, cursor: "next" }]);
    assert.equal(result.directory.state, "local-end");
    assert.equal(result.directory.work, 1);
    assert.equal(result.directory.noOrigin, 1);
    assert.equal(result.cloudCoverage, "unknown");
    assert.equal(result.cache, null);
    assert(!JSON.stringify(result).includes(threadId));
});

test("a changed revision, mixed host or repeated cursor cannot publish a directory", async () => {
    let revision = 0;
    const catalog = {
        readStatus: async () => status(++revision),
        readPage: async () => ({ entries: [row], nextCursor: null }),
    };
    const read = async (source: ClientCatalog) =>
        (await probeCloudClient({}, source, account, current, route)).directory.state;
    assert.equal(await read(catalog), "changed");
    assert.equal(
        await read({
            ...catalog,
            readPage: async () => ({ entries: [{ ...row, hostId: "other" }], nextCursor: null }),
        }),
        "unverified",
    );
    assert.equal(
        await read({ ...catalog, readPage: async () => ({ entries: [row], nextCursor: "next" }) }),
        "unverified",
    );
    assert.equal(
        await read({ ...catalog, readStatus: async () => ({ hosts: [] }) }),
        "not-attached",
    );
});

test("retiring the visit discards in-flight results", async () => {
    const visit = new AbortController();
    const catalog = {
        readStatus: async () => status(),
        readPage: async () => {
            visit.abort(new Error("retired"));
            return { entries: [], nextCursor: null };
        },
    };
    const check = () => visit.signal.throwIfAborted();
    await assert.rejects(probeCloudClient({}, catalog, account, check, route), /retired/);
});

test("passive cache inspection distinguishes missing, pending, empty and partial pages", async () => {
    assert.deepEqual(parseCloudRequest({ action: "client-probe", id: "ignored" }), {
        action: "client-probe",
    });
    const entries = [
        { queryKey: ["chatgpt-conversations", 20, true, true], state: { status: "pending" } },
        {
            queryKey: ["chatgpt-conversations", "tpp", 20, true, false],
            state: { data: { pages: [{ items: [] }] } },
        },
        {
            queryKey: ["chatgpt-projects", 20, "v2"],
            state: {
                data: {
                    pages: [{ items: [{ gizmo: { gizmo: { id: "g-p-one" } } }], cursor: "next" }],
                },
            },
        },
        { queryKey: ["chatgpt-archived-conversations", 20, true, "other"], state: { data: {} } },
        {
            queryKey: ["chatgpt-archived-conversations", 20, true, account.accountId],
            state: { data: { pages: [{ page: { items: [{ id: threadId }] }, nextOffset: null }] } },
        },
        {
            queryKey: ["chatgpt-conversation", threadId],
            state: { data: { conversation_id: threadId, title: "private" } },
        },
    ];
    const queryClient = { getQueryCache: () => ({ getAll: () => entries }) };
    const { cache } = await probeCloudClient({ queryClient }, undefined, account, current, route);
    assert(cache);
    assert.equal(cache.chat.pending, 1);
    assert.equal(cache.chat.loaded, 0);
    assert.equal(cache.work.loaded, 1);
    assert.equal(cache.work.rows, 0);
    assert.equal(cache.archive.queries, 1);
    assert.equal(cache.archive.rows, 1);
    assert.equal(cache.projects.more, 1);
    assert.equal(cache.currentDetail.loaded, 1);
    assert.equal(cache.projectThreads.queries, 0);
    assert(!JSON.stringify(cache).includes("private"));
});

test("the client catalog keeps a cloneable list of unambiguous native entries for existing readers", async () => {
    const other = { ...row, threadId: threadId.replace(/1$/, "2") };
    const latest = { ...other, displayTitle: "latest", sourceUpdatedAt: 25, asyncStatus: 1 };
    const result = await readClientCatalog(
        {
            readStatus: async () => status(),
            readPage: async () => ({
                entries: [row, latest, other, { ...row, conversationOrigin: null }, row],
                nextCursor: null,
            }),
        },
        account,
        current,
    );
    assert.equal(result.state, "local-end");
    const entries: readonly ClientEntry[] = structuredClone(result).entries;
    assert.deepEqual(entries, [latest]);
});
