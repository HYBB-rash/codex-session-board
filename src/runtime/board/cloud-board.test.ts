import assert from "node:assert/strict";
import { test } from "node:test";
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
