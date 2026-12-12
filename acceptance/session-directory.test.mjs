import assert from "node:assert/strict";
import { test } from "node:test";
import { openCloudComposer } from "../dist/extensions/desktop/cloud-composer.js";
import { encodeCardId, encodeCloudCardId } from "../dist/extensions/desktop/identity.js";
import { activeIdentities, clientDirectory, entry, workspace } from "./session-directory.mjs";

const owner = workspace("one");
const id = "00000000-0000-4000-8000-000000000011";
const other = "00000000-0000-4000-8000-000000000012";
const third = "00000000-0000-4000-8000-000000000013";
const chat = entry(id, "chat");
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
        title: chat.displayTitle,
    }));
    client.queries = [
        loaded(["chatgpt-project-conversations", project.projectId, 20], {
            pages: [{ items: [{ id: other }, { id: third }] }],
        }),
    ];
    const expected = new Set([id, other, key(id), key(other)]);
    for (const pages of [
        [[chat], [project]],
        [[project], [chat]],
    ]) {
        client.pages = pages;
        const result = await snapshot(true, codex);
        assert.deepEqual(result.cloudIssues, []);
        assert.deepEqual(activeIdentities(result, owner.accountScope), expected);
        const sources = result.recoveringSessions.map((row) => [row.id, row.cloudSource]);
        assert.deepEqual(
            new Map(sources),
            new Map([
                [key(id), "chat"],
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
        [chat],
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
        client.pages = [[entry(id, "chat", "current")]];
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
    assert.equal(current.recoveringSessions[0]?.title, "current");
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
    const publications = [];
    const draftId = `local-chatgpt:${third}`;
    const panel = Object.assign(new EventTarget(), {
        isConnected: true,
        getAttribute: () => generation,
        setAttribute: (_name, value) => publications.push(JSON.parse(value)),
        querySelector: () => ({ setAttribute() {} }),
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
        );
    return { open, publications, settle: (result) => settle(result) };
}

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
        settle(row.threadId);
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
        assert.deepEqual(listed.sessions, []);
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
