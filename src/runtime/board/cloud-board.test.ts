import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudConversation } from "../../extensions/cloud-directory.js";
import type { CloudChange } from "../../extensions/desktop/cloud-mutation.js";
import { createDesktopConnection } from "../../extensions/desktop/connection.js";
import { isThreadId } from "../../extensions/desktop/identity.js";
import type { CardRecord } from "../../extensions/records.js";
import { type BoardSession, sessionRevision } from "../../ui/session.js";
import { createCloudBoard } from "./cloud-board.js";
import type { PendingCloudWrite } from "./cloud-write-journal.js";

test("a cloud card retains its note and priority when dragged from unplaced", async () => {
    const id = "00000000-0000-4000-8000-000000000001";
    assert(isThreadId(id));
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const conversation = {
        id,
        title: "Cloud chat",
        origin: null,
        projectId: null,
        archived: false,
        createdAt: null,
        updatedAt: null,
    };
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            if (command.kind === "context") return { ...owner, sections: [] };
            assert.equal(command.kind, "cloud");
            assert.equal(command.action, "directory");
            return { conversations: [conversation], projects: [], issues: [], conflicts: [] };
        },
    });
    const records: Record<string, CardRecord> = {};
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => records,
        async save(update) {
            assert.equal(update.account, owner.accountScope);
            records[update.id] = update.record;
        },
    });
    const base = {
        accountScope: owner.accountScope,
        states: { review: "Review" },
        sessions: [] as BoardSession[],
    };
    const loaded = await board.snapshot(base, false);
    const card = loaded.sessions[0];
    assert(card);
    const noted = await board.edit(base, { ...sessionRevision(card), state: null, note: "Review" });
    assert.equal(noted.session.state, null);
    const revision = noted.session.priorityRevision;
    assert(revision);
    assert.deepEqual(
        await board.priority(card.id, {
            ...revision,
            kind: "cloud",
            value: "high",
            accountScope: owner.accountScope,
        }),
        { ok: true },
    );
    const refreshed = (await board.snapshot(base, false)).sessions[0];
    assert(refreshed);
    const placed = await board.edit(base, { ...sessionRevision(refreshed), state: "review" });
    assert.equal(placed.session.state, "review");
    assert.equal(placed.session.note, "Review");
    assert.equal(placed.session.priority, "high");
});

test("active cloud cards copy the same private destination as the App", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const project = { id: "g-p-fixture", title: "Fixture project" };
    const conversations = [
        { origin: null, projectId: project.id, archived: false },
        { origin: "tpp", projectId: null, archived: false },
        { origin: null, projectId: null, archived: true },
    ].map((row, index) => {
        const id = `00000000-0000-4000-8000-00000000000${index + 1}`;
        assert(isThreadId(id));
        return { ...row, id, title: "Cloud", createdAt: null, updatedAt: null };
    });
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            assert.equal(command.action, "directory");
            return { conversations, projects: [project], issues: [], conflicts: [] };
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => ({}),
        async save() {},
    });
    const snapshot = await board.snapshot(
        {
            accountScope: owner.accountScope,
            states: {},
            sessions: [] as BoardSession[],
            archivedSessions: [] as BoardSession[],
        },
        false,
    );
    assert.deepEqual(
        snapshot.sessions.map(({ cloudSource, sessionLink }) => [cloudSource, sessionLink]),
        [
            ["chat", { url: "https://chatgpt.com/c/00000000-0000-4000-8000-000000000001" }],
            ["work", { url: "https://chatgpt.com/c/00000000-0000-4000-8000-000000000002" }],
        ],
    );
    assert.equal(snapshot.archivedSessions.length, 1);
    assert.equal(snapshot.archivedSessions[0]?.sessionLink, undefined);
});

test("external archive changes move cards while keeping their board records", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const before = [false, true].map((archived, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000004${index}`,
            is_archived: archived,
            conversation_origin: archived ? "tpp" : null,
        }),
    );
    const after = before.map((row) => ({ ...row, archived: !row.archived }));
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            if (command.action === "directory")
                return { conversations: before, projects: [], issues: [], conflicts: [] };
            if (command.action === "history")
                return {
                    rows: after.filter((row) => row.archived === command.archived),
                    nextOffset: null,
                };
            assert.equal(command.action, "read");
            return after.find(({ id }) => id === command.id);
        },
    });
    const records = Object.fromEntries(
        before.map((row) => [
            JSON.stringify(["chatgpt", owner.accountScope, row.id]),
            {
                note: row.archived ? "Work note" : "Chat note",
                state: "review",
                version: 2,
                inputVersion: 0,
            },
        ]),
    );
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => records as Record<string, CardRecord>,
        async save() {
            assert.fail("archive detection rewrote a board record");
        },
    });
    const base = {
        accountScope: owner.accountScope,
        states: { review: "Review" },
        sessions: [] as BoardSession[],
        archivedSessions: [] as BoardSession[],
    };
    const initial = await board.snapshot(base, false, true);
    assert.equal(initial.sessions[0]?.cloudSource, "chat");
    await new Promise<void>((resolve) => setImmediate(resolve));
    const current = await board.snapshot(base, false);
    assert.deepEqual(
        current.sessions.map(({ cloudSource, note, state }) => [cloudSource, note, state]),
        [["work", "Work note", "review"]],
    );
    assert.deepEqual(
        current.archivedSessions.map(({ cloudSource, note }) => [cloudSource, note]),
        [["chat", "Chat note"]],
    );
});

test("a reconnected cloud board reads the window's unfinished archive result by ID", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const before = cloudConversation({
        id: "00000000-0000-4000-8000-000000000052",
        conversation_origin: "tpp",
        is_archived: true,
    });
    const observed: [string, string, boolean][] = [];
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            if (command.action === "directory")
                return { conversations: [before], projects: [], issues: [], conflicts: [] };
            if (command.action === "history")
                return { rows: command.archived ? [before] : [], nextOffset: null };
            assert.equal(command.action, "read");
            assert.equal(command.id, before.id);
            return { ...before, archived: false };
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => ({}),
        async save() {},
        archiveResultTargets: () => [before.id],
        observeArchive: (scope, id, archived) => observed.push([scope, id, archived]),
    });
    const base = {
        accountScope: owner.accountScope,
        states: {},
        sessions: [] as BoardSession[],
        archivedSessions: [] as BoardSession[],
    };
    const initial = await board.snapshot(base, false, true);
    const id = initial.archivedSessions[0]?.id;
    assert(id);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(observed, [[owner.accountScope, id, false]]);
    const current = await board.snapshot(base, false);
    assert.equal(current.sessions[0]?.id, id);
});

const lostWriteCases = [
    { change: { kind: "rename", title: "Updated", previousTitle: "Original" }, archived: false },
    { change: { kind: "archive", archived: true, updatedAt: 0 }, archived: false },
    { change: { kind: "archive", archived: false, updatedAt: 0 }, archived: true },
] satisfies { change: CloudChange; archived: boolean }[];

for (const { change, archived } of lostWriteCases) {
    const operation = change.kind === "rename" ? "rename" : archived ? "restore" : "archive";
    test(`the normal board poll reads back a lost cloud ${operation} receipt without resending`, async () => {
        const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
        const before = cloudConversation({
            id: "00000000-0000-4000-8000-000000000050",
            title: "Original",
            conversation_origin: archived ? "tpp" : null,
            is_archived: archived,
        });
        const after =
            change.kind === "rename"
                ? { ...before, title: change.title }
                : { ...before, archived: change.archived };
        let journal: PendingCloudWrite | undefined;
        let writes = 0;
        let routeProtected = false;
        const archiving = change.kind === "archive" && change.archived;
        const desktop = createDesktopConnection({
            bootstrap: () => null,
            async send() {},
            async sidebar(command) {
                assert.equal(command.kind, "cloud");
                if (command.action === "directory")
                    return { conversations: [before], projects: [], issues: [], conflicts: [] };
                if (command.action === "history")
                    return {
                        rows: before.archived === command.archived ? [before] : [],
                        nextOffset: null,
                    };
                if (command.action === "change") {
                    assert.equal(routeProtected, archiving);
                    writes++;
                    journal = { id: command.id, change: command.change, receipt: "fixture" };
                    if (change.kind === "rename") throw new Error("App receipt connection closed");
                    return { status: "pending" };
                }
                assert.equal(command.action, "read");
                assert.equal(command.id, before.id);
                return after;
            },
        });
        const board = createCloudBoard(desktop, {
            owner: () => owner,
            load: async () => ({}),
            async save() {},
            pendingWrites: async () => (journal ? [journal] : []),
            protectArchive(route, id) {
                assert(archiving);
                assert.equal(route, "fixture");
                assert.equal(id, before.id);
                routeProtected = true;
                return () => {
                    routeProtected = false;
                };
            },
            async settleWrite(scope, receipt) {
                assert.equal(scope, owner.accountScope);
                assert.equal(receipt, journal?.receipt);
                journal = undefined;
            },
        });
        const base = {
            accountScope: owner.accountScope,
            states: {},
            sessions: [] as BoardSession[],
            archivedSessions: [] as BoardSession[],
        };
        const initial = await board.snapshot(base, false);
        const card = [...initial.sessions, ...initial.archivedSessions][0];
        assert(card);
        const result = board.changeConversation(card.id, change, "fixture");
        if (change.kind === "rename") await assert.rejects(result, /App receipt connection closed/);
        else assert.deepEqual(await result, { status: "pending" });
        assert.equal(routeProtected, false);
        assert(journal);
        await board.snapshot(base, false, true);
        await new Promise<void>((resolve) => setImmediate(resolve));
        const current = await board.snapshot(base, false, true);
        const settled = (after.archived ? current.archivedSessions : current.sessions)[0];
        assert.equal(settled?.title, after.title);
        assert.equal(settled?.canRename, true);
        assert.equal(settled?.archivePending, undefined);
        assert.equal(journal, undefined);
        assert.equal(writes, 1);
    });
}
