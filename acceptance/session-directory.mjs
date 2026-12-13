import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cloudWorld } from "../dist/extensions/desktop/cloud.js";
import { createDesktopConnection } from "../dist/extensions/desktop/connection.js";
import { accountKey } from "../dist/extensions/desktop/identity.js";
import { createCloudBoard } from "../dist/runtime/board/authority/ports/window.js";

export function activeIdentities(snapshot, scope) {
    assert.equal(snapshot.accountScope, scope);
    const current = snapshot.sessions.filter((card) => !card.archived);
    const rows = [...current, ...snapshot.recoveringSessions];
    const ids = new Set(rows.map(({ id }) => id));
    assert.equal(ids.size, rows.length, "duplicate active identity");
    for (const { id } of snapshot.archivedSessions) assert(!ids.has(id), `also archived: ${id}`);
    return ids;
}

export function workspace(accountId, userId = "user") {
    const key = accountKey({ accountId, userId });
    return { accountId, userId, accountScope: createHash("sha256").update(key).digest("hex") };
}

export function entry(threadId, mode, displayTitle = "Same title") {
    return {
        threadId,
        displayTitle,
        conversationOrigin: mode === "work" ? "tpp" : null,
        sourceKind: "chatgpt",
        sourceUpdatedAt: 20,
    };
}

function catalog(owner, client) {
    const { pages, requests } = client;
    const hostId = `chatgpt:${owner.accountId}:${owner.userId}`;
    return {
        readStatus: async () => ({
            hosts: [{ hostId, revision: client.revision, isComplete: client.complete }],
        }),
        async readPage(input) {
            requests.push(input);
            assert.equal(input.hostId, hostId);
            assert.equal(input.sourceHistory, false);
            const index = Number(input.cursor ?? 0);
            const source = pages[index];
            const page = typeof source === "function" ? await source(input) : source;
            return {
                entries: page.map((row) => ({ hostId, ...row })),
                nextCursor: client.cursor
                    ? client.cursor(index)
                    : index + 1 < pages.length
                      ? String(index + 1)
                      : null,
            };
        },
    };
}

function testClient(owner) {
    return {
        owner,
        online: true,
        revision: 1,
        complete: true,
        pages: [[]],
        queries: [],
        requests: [],
        records: {},
        saves: [],
    };
}

export function clientDirectory(owner) {
    const client = testClient(owner);
    const queryClient = { getQueryCache: () => ({ getAll: () => client.queries }) };
    const unexpected = () => assert.fail("unexpected navigation or independent fetch");
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        send: unexpected,
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            assert(["client-directory", "read"].includes(command.action));
            const visit = client.owner;
            return cloudWorld(
                command,
                { queryClient },
                unexpected,
                () => assert.equal(client.owner, visit, "retired visit"),
                unexpected,
                catalog(visit, client),
                () => client.online,
            );
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => client.owner,
        readConfirmation: async () => client.confirmation,
        load: async () => client.records,
        save: async ({ account, id, record }) => {
            assert.equal(account, client.owner.accountScope);
            client.records[id] = record;
            client.saves.push(id);
        },
    });
    function snapshot(force = true, sessions = []) {
        const states = { review: "Review", in_progress: "Running", deferred: "Deferred" };
        const base = {
            accountScope: client.owner.accountScope,
            states,
            sessions,
            recoveringSessions: [],
            archivedSessions: [],
        };
        return board.snapshot(base, force, true);
    }
    return { client, board, snapshot };
}
