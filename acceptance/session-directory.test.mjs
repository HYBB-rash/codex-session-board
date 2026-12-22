import assert from "node:assert/strict";
import { test } from "node:test";
import {
    activeCloudDraft,
    assignedCloudDraft,
    openCloudComposer,
} from "../dist/extensions/desktop/cloud-composer.js";
import { encodeCardId, encodeCloudCardId } from "../dist/extensions/desktop/identity.js";
import { activeIdentities, clientDirectory, entry, workspace } from "./session-directory.mjs";

import "./verify-directory-overlap.mjs";

const owner = workspace("one");
const id = "00000000-0000-4000-8000-000000000011";
const other = "00000000-0000-4000-8000-000000000012";
const third = "00000000-0000-4000-8000-000000000013";
const chat = entry(id, "chat");
const primary = entry(id, "work");
const work = entry(other, "work");
const key = (thread, account = owner) => encodeCloudCardId(account.accountScope, thread);

function loaded(queryKey, data) {
    return {
        queryKey,
        state: { status: "success", fetchStatus: "idle", isInvalidated: false, data },
    };
}

test("the current window keeps Codex and client identities separate across page order and project views", async () => {
    const { client, snapshot } = clientDirectory(owner);
    const project = { ...work, projectId: "g-p-one" };
    const codex = [id, other].map((threadId) => ({
        id: encodeCardId("local", threadId),
        threadId,
        hostId: "local",
        title: primary.displayTitle,
    }));
    client.queries = [
        loaded(["chatgpt-project-conversations", project.projectId, 20], {
            pages: [{ items: [{ id: other }, { id: third }] }],
        }),
    ];
    const expected = new Set([id, other, key(id), key(other)]);
    for (const pages of [
        [[primary], [project]],
        [[project], [primary]],
    ]) {
        client.pages = pages;
        const result = await snapshot(true, codex);
        assert.deepEqual(result.cloudIssues, []);
        assert.deepEqual(activeIdentities(result, owner.accountScope), expected);
        const sources = result.sessions
            .filter((row) => row.cloudSource)
            .map((row) => [row.id, row.cloudSource]);
        assert.deepEqual(
            new Map(sources),
            new Map([
                [key(id), "work"],
                [key(other), "work"],
            ]),
        );
    }
    assert.deepEqual(
        client.requests.map((request) => request.cursor),
        [undefined, "1", undefined, "1"],
    );
    assert.deepEqual(client.saves, []);
});

test("returning to the first workspace cannot admit its retired second page", async () => {
    const { client, board, snapshot } = clientDirectory(owner);
    const late = Promise.withResolvers();
    const requested = Promise.withResolvers();
    client.pages = [
        [primary],
        () => {
            requested.resolve();
            return late.promise;
        },
    ];
    const retired = board.generation();
    const old = assert.rejects(snapshot(), /工作区已变更/);
    await requested.promise;
    for (const account of [workspace("two"), workspace("one", "next-user"), owner]) {
        client.owner = account;
        client.pages = [[entry(id, "work", "current")]];
        const result = await snapshot();
        assert.deepEqual(
            activeIdentities(result, account.accountScope),
            new Set([key(id, account)]),
        );
    }
    late.resolve([work]);
    await old;
    const current = await snapshot(false);
    assert.deepEqual(current.cloudIssues, []);
    assert.deepEqual(activeIdentities(current, owner.accountScope), new Set([key(id)]));
    assert.equal(current.sessions[0]?.title, "current");
    assert.deepEqual(client.saves, []);
    assert.notEqual(board.generation(), retired);
});

function runningDetail(row) {
    const prompt = { id: third, author: { role: "user" }, create_time: 20 };
    return loaded(["chatgpt-conversation", row.threadId], {
        conversation_id: row.threadId,
        conversation_origin: row.conversationOrigin,
        is_archived: false,
        update_time: 20,
        async_status: 3,
        current_node: "first",
        mapping: { first: { parent: null, message: prompt } },
    });
}

function openDraft(context, mode, generation) {
    let popup = { setAttribute() {} };
    const publications = [];
    const draftId = `local-chatgpt:${third}`;
    const panel = Object.assign(new EventTarget(), {
        isConnected: true,
        getAttribute: () => generation,
        setAttribute: (_name, value) => publications.push(JSON.parse(value)),
        querySelector: () => popup,
    });
    assert.equal(globalThis.document, undefined);
    globalThis.document = { querySelector: () => panel };
    context.after(() => {
        delete globalThis.document;
    });
    const startNewConversation = (_scope, options) => options.onFreshChatDraftCreated(draftId);
    let settle;
    const open = () =>
        openCloudComposer(
            { action: "new", pageId: id, generation, mode, projectId: null },
            {},
            () => ({ startNewConversation }),
            () => {},
            async (_route, start) => start(),
            (alias, resolve) => {
                assert.equal(alias, draftId);
                settle = resolve;
                return () => {};
            },
            async () => ({}),
        );
    return {
        open,
        publications,
        settle: (result) => settle(result),
        close: () => {
            popup = null;
        },
    };
}

test("a delayed model selection cannot open a draft after the popup has closed", async (context) => {
    const { open, close } = openDraft(context, "chat", crypto.randomUUID());
    const pending = open();
    close();
    await assert.rejects(pending, /浮层已关闭/);
});

for (const [mode, row] of [
    ["chat", chat],
    ["work", work],
]) {
    test(`${mode} publishes no blank or unassigned draft before a server ID arrives`, async (context) => {
        const generation = crypto.randomUUID();
        const { open, publications, settle } = openDraft(context, mode, generation);
        await open();
        assert.deepEqual(publications, []);
        settle(null);
        await Promise.resolve();
        assert.deepEqual(publications, []);
        await open();
        settle({ id: row.threadId, mode });
        assert.deepEqual(publications, [
            {
                generation,
                id: row.threadId,
                draftId: `local-chatgpt:${third}`,
                mode,
                projectId: null,
            },
        ]);
    });

    test(`${mode} merges an acknowledged submission, directory and confirmed execution once`, async () => {
        const { client, board, snapshot } = clientDirectory(owner);
        const draft = { mode, draftId: `local-chatgpt:${third}`, projectId: null };
        const expected = new Set([key(row.threadId)]);
        assert.deepEqual(activeIdentities(await snapshot(), owner.accountScope), new Set());
        const generation = board.generation();
        const confirm = () => board.followSubmission(generation, row.threadId, draft);
        assert.equal(board.followSubmission("retired", row.threadId, draft), false);
        assert.deepEqual(activeIdentities(await snapshot(), owner.accountScope), new Set());
        assert.equal(confirm(), true);
        confirm();
        const acknowledged = await snapshot(false);
        assert.deepEqual(activeIdentities(acknowledged, owner.accountScope), expected);
        assert.deepEqual(acknowledged.sessions, []);
        client.pages = [[{ ...row, asyncStatus: 3 }]];
        const listed = await snapshot();
        assert.deepEqual(activeIdentities(listed, owner.accountScope), expected);
        assert.equal(listed.sessions[0]?.state, "review");
        assert.deepEqual(client.saves, []);
        client.queries = [runningDetail(row)];
        for (let i = 0; i < 2; i++) {
            confirm();
            const executing = await snapshot();
            assert.deepEqual(activeIdentities(executing, owner.accountScope), expected);
            assert.equal(executing.sessions[0]?.state, "in_progress");
            assert.equal(executing.sessions[0]?.cloudSource, mode);
        }
        assert.deepEqual(client.saves, [key(row.threadId)]);
    });
}

test("overlap at any position keeps the latest client summary and a single card across refreshes", async () => {
    const { client, snapshot } = clientDirectory(owner);
    const latest = { ...primary, sourceUpdatedAt: 30, displayTitle: "latest" };
    const rows = [primary, work, entry(third, "work"), latest, work];
    for (const size of [1, 2, 3, rows.length]) {
        for (let start = 0; start < rows.length; start++) {
            const ordered = [...rows.slice(start), ...rows.slice(0, start)];
            client.pages = [];
            for (let i = 0; i < ordered.length; i += size)
                client.pages.push(ordered.slice(i, i + size));
            const result = await snapshot();
            assert.deepEqual(result.cloudIssues, []);
            assert.deepEqual(
                activeIdentities(result, owner.accountScope),
                new Set([key(id), key(other), key(third)]),
            );
            assert.equal(result.sessions.find((row) => row.id === key(id)).title, "latest");
        }
    }
});

test("foreign and malformed rows cannot mask a valid neighbor or reintroduce a conflicted ID", async () => {
    const { client, snapshot, board } = clientDirectory(owner);
    const ready = { ...work, asyncStatus: 3 };
    client.pages = [
        [chat, { ...work, hostId: "chatgpt:other:user" }, { ...work, sourceKind: "codex" }],
        [
            entry(id, "work"),
            { ...chat, threadId: "local-chatgpt:unassigned" },
            { ...chat, conversationOrigin: 2 },
        ],
        [chat, ready, { ...entry(third, "chat"), projectId: {} }],
    ];
    client.queries = [runningDetail(work), runningDetail(chat)];
    const result = await snapshot();
    assert.deepEqual(
        activeIdentities(result, owner.accountScope),
        new Set([key(other), key(third)]),
    );
    assert.deepEqual(
        result.sessions.map((row) => row.id),
        [key(other)],
    );
    assert.deepEqual(client.saves, [key(other)]);
    assert.match(result.cloudIssues.join(", "), /跳过 4 条/);
    await assert.rejects(board.verifyEdit(key(id)));
    await assert.rejects(board.verifyEdit(key(third)));
});

for (const failure of ["repeated cursor", "read error"]) {
    test(`${failure} preserves returned identities, reports the gap and verifies a missing session later`, async () => {
        const { client, board, snapshot } = clientDirectory(owner);
        const ready = { ...primary, asyncStatus: 3 };
        client.pages = [[ready]];
        client.queries = [runningDetail(primary)];
        const [before] = (await snapshot()).sessions;
        assert.equal(before.id, key(id));
        const added = entry(third, "work");
        client.pages = [[work], [added]];
        if (failure === "read error")
            client.pages.push(() => {
                throw new Error("broken");
            });
        else client.cursor = () => "1";
        client.requests.length = 0;
        const partial = await snapshot();
        assert.equal(client.requests.length, client.pages.length);
        assert.match(partial.cloudIssues.join(), failure === "read error" ? /读取/ : /游标/);
        assert.deepEqual(
            activeIdentities(partial, owner.accountScope),
            new Set([key(id), key(other), key(third)]),
        );
        assert.deepEqual(
            partial.sessions.map((row) => row.id),
            [key(other), key(third)],
        );
        assert.equal(
            partial.recoveringSessions.find((row) => row.id === before.id).lastState,
            "in_progress",
        );
        await assert.rejects(board.verifyEdit(before.id));
        client.pages = [[ready, work, added]];
        delete client.cursor;
        const confirmed = await snapshot();
        assert.deepEqual(confirmed.cloudIssues, []);
        assert.equal(confirmed.sessions[0].id, before.id);
        assert.deepEqual(client.saves, [before.id]);
    });
}

test("a changed client revision restarts at the head once and distinguishes rows absent from the stable pass", async () => {
    const { client, snapshot } = clientDirectory(owner);
    const ready = { ...primary, asyncStatus: 3 };
    const stale = { ...work, asyncStatus: 3 };
    client.queries = [runningDetail(primary), runningDetail(work)];
    client.pages = [
        () => {
            if (client.revision === 1) {
                client.revision++;
                return [stale];
            }
            return [ready];
        },
        [entry(third, "work")],
    ];
    const result = await snapshot();
    assert.deepEqual(
        client.requests.slice(0, 4).map(({ cursor }) => cursor),
        [undefined, "1", undefined, "1"],
    );
    assert.deepEqual(
        activeIdentities(result, owner.accountScope),
        new Set([key(id), key(other), key(third)]),
    );
    assert.deepEqual(
        result.sessions.map((row) => row.id),
        [key(id), key(third)],
    );
    assert.deepEqual(client.saves, [key(id)]);
    assert.match(result.cloudIssues.join(), /核对/);
});

test("continuous directory churn publishes summaries only and never retries indefinitely", async () => {
    const { client, board, snapshot } = clientDirectory(owner);
    const ready = { ...primary, asyncStatus: 3 };
    client.queries = [runningDetail(primary)];
    client.pages = [
        () => {
            client.revision++;
            return [ready];
        },
    ];
    const result = await snapshot();
    assert.equal(client.requests.length, 2);
    assert.match(result.cloudIssues.join(), /变化/);
    assert.deepEqual(result.sessions, []);
    assert.deepEqual(activeIdentities(result, owner.accountScope), new Set([key(id)]));
    await assert.rejects(board.verifyEdit(key(id)));
    assert.deepEqual(client.saves, []);
    client.pages = [[ready]];
    client.complete = false;
    const stable = await snapshot();
    assert.match(stable.cloudIssues.join(), /未完成/);
    assert.equal(stable.sessions[0].id, key(id));
    assert.deepEqual(client.saves, [key(id)]);
});

for (const reset of ["refresh", "reconnect", "workspace round trip"]) {
    test(`a different origin cannot take over a confirmed ID after ${reset}`, async () => {
        const { client, board, snapshot } = clientDirectory(owner);
        const original = { ...chat, asyncStatus: 3, displayTitle: "Chat only" };
        client.pages = [[original]];
        client.queries = [runningDetail(original)];
        const [saved] = (await snapshot()).sessions;
        const ledger = structuredClone(client.records);
        if (reset === "reconnect") {
            client.online = false;
            assert.deepEqual((await snapshot()).sessions, []);
            client.online = true;
        }
        if (reset === "workspace round trip") {
            client.owner = workspace("away");
            client.pages = [[]];
            await snapshot();
            client.owner = owner;
        }
        const collision = { ...entry(id, "work", "unrelated"), asyncStatus: 3 };
        client.pages = [[collision, work], [work]];
        client.queries = [runningDetail(collision)];
        const conflict = await snapshot();
        assert.deepEqual(
            conflict.sessions.map((row) => row.id),
            [key(other)],
        );
        assert.match(conflict.cloudIssues.join(), /冲突/);
        assert(!JSON.stringify(conflict).includes("unrelated"));
        assert(activeIdentities(conflict, owner.accountScope).has(key(other)));
        await assert.rejects(board.verifyEdit(saved.id));
        assert.deepEqual(client.records, ledger);
        client.pages = [[work, original]];
        client.queries = [runningDetail(original)];
        const recovered = await snapshot();
        assert.deepEqual(recovered.cloudIssues, []);
        assert.equal(recovered.sessions.find((row) => row.id === saved.id).cloudSource, "chat");
        assert.equal(recovered.sessions.find((row) => row.id === saved.id).version, saved.version);
        assert.deepEqual(client.saves, [saved.id]);
    });
}

function verifiedAssignment(draftId) {
    const selected = crypto.randomUUID();
    const node = { id: selected, message: { id: selected } };
    const atoms = {
        jS: "id",
        fl: "loaded",
        uh: "origin",
        zn: "project",
        Od: "selected",
        Jv: "nodes",
    };
    const formal = {
        id,
        loaded: true,
        origin: "tpp",
        project: null,
        selected,
        nodes: { [selected]: node },
    };
    let alias = { ...formal };
    const reader = { get: (atom, key) => (key === draftId ? alias : formal)[atom] };
    const assignment = () => assignedCloudDraft(reader, atoms, draftId, null);
    for (const invalid of [
        { loaded: false },
        { id: other },
        { selected: other },
        { nodes: {} },
        { origin: null },
        { project: "g-p-other" },
    ]) {
        alias = { ...formal, ...invalid };
        assert.equal(assignment(), undefined);
    }
    alias = { ...formal };
    assert.equal(assignedCloudDraft(reader, atoms, draftId, "g-p-other"), undefined);
    for (const origin of [undefined, "unsupported"]) {
        formal.origin = alias.origin = origin;
        assert.equal(assignment(), undefined);
    }
    formal.origin = alias.origin = "tpp";
    const verified = assignment();
    assert.deepEqual(verified, { id, mode: "work" });
    return { assignment, formal, alias };
}

async function settleAssignment(context, preference) {
    const { client, board, snapshot } = clientDirectory(owner);
    await snapshot();
    const generation = board.generation();
    const { open, publications, settle } = openDraft(context, preference, generation);
    await open();
    const draftId = `local-chatgpt:${third}`;
    const target = verifiedAssignment(draftId);
    assert.deepEqual(publications, []);
    settle(target.assignment());
    assert.equal(publications.length, 1);
    const { mode, projectId } = publications[0];
    assert.equal(mode, "work");
    assert(board.followSubmission(generation, id, { mode, projectId, draftId }));
    const listed = { ...entry(id, "work"), asyncStatus: 3 };
    client.pages = [[listed]];
    client.queries = [runningDetail(listed)];
    const confirmed = await snapshot();
    assert.equal(confirmed.sessions.length, 1);
    assert.equal(confirmed.sessions[0].cloudSource, "work");
    assert.equal(confirmed.sessions[0].state, "in_progress");
    assert.deepEqual(confirmed.recoveringSessions, []);
    assert.deepEqual(client.saves, [key(id)]);
    return target;
}

test("a native send can assign a different source than the composer preference", async (context) => {
    const { formal, alias, assignment } = await settleAssignment(context, "chat");
    formal.origin = alias.origin = null;
    assert.deepEqual(assignment(), { id, mode: "chat" });
});

test("a Work composer preference cannot establish a submission without a matching native source", async (context) => {
    await settleAssignment(context, "work");
});

test("neither a draft acknowledgement nor a stale detail overrides a conflicting client origin", async () => {
    const { client, board, snapshot } = clientDirectory(owner);
    const draft = { mode: "chat", draftId: `local-chatgpt:${third}`, projectId: null };
    const generation = board.generation();
    assert.equal(board.followSubmission(generation, id, draft), true);
    const collision = { ...entry(id, "work"), asyncStatus: 3 };
    client.pages = [[collision, work]];
    client.queries = [runningDetail(collision)];
    const conflict = await snapshot();
    assert.deepEqual(
        conflict.sessions.map((row) => row.id),
        [key(other)],
    );
    assert.deepEqual(client.saves, []);
    assert.equal(conflict.recoveringSessions.find((row) => row.id === key(id)).cloudSource, "chat");
    const original = { ...chat, asyncStatus: 3 };
    client.pages = [[original]];
    client.queries = [runningDetail(original)];
    assert.equal((await snapshot()).sessions[0].id, key(id));
    client.pages = [[collision]];
    client.queries = [runningDetail(collision)];
    await assert.rejects(board.verifyEdit(key(id)));
});

test("a confirmation arriving between pages updates only its own row", async () => {
    const { client, board, snapshot } = clientDirectory(owner);
    const ready = { ...primary, asyncStatus: 3 };
    client.pages = [[ready]];
    client.queries = [runningDetail(ready)];
    await snapshot();
    client.confirmation = {
        revision: 1,
        row: {
            id,
            title: "confirmed",
            archived: false,
            origin: "tpp",
            projectId: null,
            updatedAt: 30,
        },
    };
    client.pages = [
        [ready],
        async () => {
            await board.receiveConfirmation(1);
            return [ready, work];
        },
    ];
    const result = await snapshot();
    assert.deepEqual(activeIdentities(result, owner.accountScope), new Set([key(id), key(other)]));
    assert.equal(result.sessions[0].title, "confirmed");
    assert.deepEqual(client.saves, [key(id)]);
});

for (const mode of ["chat", "work"]) {
    test(`${mode} disconnect during a page retires that request and recovers sessions independently`, {
        timeout: 5000,
    }, async () => {
        const { client, board, snapshot } = clientDirectory(owner);
        const ready = { ...entry(id, mode, "current"), asyncStatus: 3 };
        const sibling = { ...entry(other, mode, "sibling"), asyncStatus: 3 };
        client.pages = [[ready, sibling]];
        client.queries = [runningDetail(ready), runningDetail(sibling)];
        assert.equal((await snapshot()).sessions.length, 2);
        const retired = board.generation();
        const held = Promise.withResolvers();
        const request = Promise.withResolvers();
        client.pages = [
            [{ ...ready, displayTitle: "stale" }],
            () => {
                request.resolve();
                return held.promise;
            },
        ];
        const late = snapshot();
        await request.promise;
        client.online = false;
        board.clientDisconnected();
        const disconnected = await snapshot(false);
        assert.deepEqual(activeIdentities(disconnected, owner.accountScope), new Set());
        assert.deepEqual(disconnected.archivedSessions, []);
        assert.equal(board.generation(), undefined);
        client.online = true;
        client.pages = [[ready], [ready, sibling]];
        client.queries = [runningDetail(ready)];
        const partial = await snapshot();
        const generation = board.generation();
        assert.notEqual(generation, retired);
        assert.equal(
            board.followSubmission(retired, third, {
                mode,
                draftId: `local-chatgpt:${third}`,
                projectId: null,
            }),
            false,
        );
        assert.equal(partial.sessions[0].title, "current");
        assert.equal(partial.sessions[1].state, "in_progress");
        assert.equal(partial.sessions[1].canArchive, true);
        await board.verifyEdit(key(other));
        held.resolve([entry(third, mode)]);
        await assert.rejects(late, /工作区已变更/);
        assert.deepEqual(await snapshot(false), partial);
        client.queries.push(runningDetail(sibling));
        const restored = await snapshot();
        assert.equal(restored.sessions.length, 2);
        assert.deepEqual(restored.recoveringSessions, []);
        assert.deepEqual(client.saves, [key(id), key(other)]);
    });
}

for (const origin of [null, "tpp"])
    test(`${origin ?? "chat"} rechecks the exact active branch before announcing an unlisted native session`, () => {
        const draft = `local-chatgpt:${crypto.randomUUID()}`,
            id = crypto.randomUUID(),
            turnId = crypto.randomUUID();
        const metadata = { isOptimistic: false, omittedErrorChildCount: 0 };
        const formal = {
            jS: id,
            fl: true,
            uh: origin,
            zn: "g-p-one",
            Od: turnId,
            Jv: { [turnId]: { id: turnId, message: { id: turnId } } },
            H: true,
            LT: crypto.randomUUID(),
            R1: crypto.randomUUID(),
            Dm: { [turnId]: metadata },
            fY: {
                promptMessageId: turnId,
                requestId: turnId,
                isTemporaryChat: false,
                retryPending: false,
            },
        };
        const atoms = Object.fromEntries(Object.keys(formal).map((k) => [k, k]));
        const activity = {
            turnId,
            promptAt: 10,
            phase: { turnId, state: "in_progress", terminal: false, at: 10 },
        };
        const testDraft = (patch = {}, alias = {}, change = {}) =>
            activeCloudDraft(
                {
                    get: (atom, key) =>
                        (key === id ? { ...formal, ...patch } : { ...formal, ...alias })[atom],
                },
                atoms,
                id,
                draft,
                { ...activity, ...change },
            );
        assert.deepEqual(testDraft(), {
            id,
            mode: origin ? "work" : "chat",
            projectId: "g-p-one",
            turnId,
        });
        for (const patch of [
            { H: false },
            { R1: null },
            { LT: null },
            { Dm: {} },
            { fY: { ...formal.fY, isTemporaryChat: true } },
            { fY: { ...formal.fY, retryPending: true } },
            { Dm: { [turnId]: { ...metadata, isOptimistic: true } } },
        ])
            assert.equal(testDraft(patch), undefined);
        for (const alias of [
            { uh: "other" },
            { jS: crypto.randomUUID() },
            { Od: crypto.randomUUID() },
            { zn: null },
            { Jv: {} },
        ])
            assert.equal(testDraft({}, alias), undefined);
        for (const change of [{ phase: null }, { turnId: crypto.randomUUID() }, { handoff: true }])
            assert.equal(testDraft({}, {}, change), undefined);
    });
