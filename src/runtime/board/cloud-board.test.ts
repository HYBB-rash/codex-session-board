import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudConversation } from "../../extensions/cloud-directory.js";
import { createDesktopConnection } from "../../extensions/desktop/connection.js";
import { isThreadId } from "../../extensions/desktop/identity.js";
import type { CardRecord } from "../../extensions/records.js";
import { type BoardSession, sessionRevision } from "../../ui/session.js";
import { createCloudBoard } from "./cloud-board.js";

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
