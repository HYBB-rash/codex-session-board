import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { accountKey } from "../../dist/extensions/desktop/identity.js";
import { cloudCatalogueStore } from "../../dist/runtime/board/authority/cloud-catalog-store.js";
import { createHistorySync } from "../../dist/runtime/board/authority/cloud-history-sync.js";
import { createBoardAuthority } from "../../dist/runtime/board/authority/ports/host.js";
import { createCloudBoard } from "../../dist/runtime/board/authority/ports/window.js";
import {
    cloudWorkspaceScope,
    saveCloudWorkspace,
} from "../../dist/runtime/board/authority/storage.js";
import { sessionRevision } from "../../dist/ui/session.js";
import { until } from "./composer/native-composer-cdp.mjs";

function simulateHistory(id) {
    const { lab } = window;
    const api = lab.load("Kwur").Request;
    lab.scans = [];
    Object.defineProperty(api, "safeGet", {
        configurable: true,
        value: async (path, args) => {
            if (
                path === "/conversation/{conversation_id}" &&
                args.parameters.path.conversation_id === id
            ) {
                return {
                    conversation_id: id,
                    conversation_origin: lab.row.conversationOrigin,
                    title: lab.row.displayTitle,
                    update_time: lab.row.sourceUpdatedAt,
                    is_archived: lab.archived,
                };
            }
            if (path === "/gizmos/snorlax/sidebar") return { items: [], cursor: null };
            if (path !== "/conversations" || id !== lab.row.threadId)
                throw Error("unexpected request");
            const { is_archived, offset, limit } = args.parameters.query;
            lab.scans.push(is_archived);
            const items =
                is_archived !== lab.archived
                    ? []
                    : [
                          {
                              id,
                              conversation_origin: lab.row.conversationOrigin,
                              title: lab.row.displayTitle,
                              update_time: lab.row.sourceUpdatedAt,
                              is_archived,
                          },
                      ];
            return { items, offset, limit, total: items.length };
        },
    });
}

function transport(app, owner, cloud, document, mode, replies) {
    return {
        context: async () => owner,
        cloud(command) {
            return cloud.desktop(
                { ...owner, ...command, kind: "cloud" },
                async (script) => {
                    const result = await app.evaluate(script);
                    if (command.action === "change") {
                        replies.push([result.status, result.row?.archived]);
                        if (mode !== "restore" || !command.change.archived)
                            throw Error("Dropped completed operation response");
                    }
                    return result;
                },
                document,
            );
        },
    };
}
function openBoard({ app, owner, id, folder, base, mode, replies, revisions }) {
    const { accountScope } = base;
    const { cloud, storage } = createBoardAuthority(folder, "desktop", {
        confirmation: (revision) => revisions.push(revision),
        recordsChanged() {},
    });
    const document = {};
    const records = storage.get("codex-enhancer:cloud-board-records");
    const access = (input) => records(async () => owner, input, undefined, document);
    const pending = () => cloud.pending(accountScope, async () => owner);
    const board = createCloudBoard(transport(app, owner, cloud, document, mode, replies), {
        owner: () => ({ ...owner, accountScope }),
        load: access,
        save: access,
        pendingWrites: pending,
    });
    const snapshot = () => board.snapshot(base, true, true);
    const card = async () => {
        const found = (await snapshot()).sessions.find((item) => item.threadId === id);
        assert.ok(found?.canArchive);
        assert.equal(found.inputVersion, 0);
        return found;
    };
    const place = async (state) =>
        board.edit(base, {
            ...sessionRevision(await card()),
            intent: "set-cloud-state",
            cloudState: state,
            note: "kept",
        });
    const synchronize = () =>
        cloud.synchronize(
            { accountScope, mode: "start" },
            (script) => app.evaluate(script),
            document,
        );
    return { board, pending, snapshot, card, place, synchronize };
}

async function synchronize(initial, folder, scope, app) {
    const history = createHistorySync(folder, cloudCatalogueStore(folder));
    await initial.synchronize();
    await until(() => history.progress(scope)?.state !== "running", "explicit history read");
    assert.equal(history.progress(scope)?.state, "read", JSON.stringify(history.progress(scope)));
    assert.deepEqual(await app.evaluate("window.lab.scans"), [false, true]);
}

async function checkReopen(open) {
    const reopened = open();
    const restored = await reopened.card();
    assert(restored.manual && restored.state === "review" && restored.note === "kept");
    await reopened.place("blocked");
    assert.equal((await reopened.card()).state, "blocked");
    assert.deepEqual(await reopened.pending(), []);
}

async function restore(initial, boardRoute) {
    const [archived] = (await initial.snapshot()).archivedSessions;
    assert(archived?.canRestore);
    return initial.board.changeConversation(
        archived,
        { kind: "archive", archived: false, updatedAt: archived.updatedAt },
        boardRoute,
    );
}

export function archiveRecovery(app, owner, id, mode) {
    const folder = mkdtempSync(join(process.env.HOME, "archive-reply-"));
    const accountScope = cloudWorkspaceScope(accountKey(owner));
    const base = { accountScope, states: { review: 1, blocked: 1 }, sessions: [] };
    saveCloudWorkspace(folder, accountScope, true);
    const replies = [];
    const revisions = [];
    const open = () => openBoard({ app, owner, id, folder, base, mode, replies, revisions });
    const initial = open();
    async function submit(boardRoute) {
        await app.call(simulateHistory, id);
        await initial.place("review");
        const selection = await initial.card();
        let result = await initial.board.changeConversation(
            selection,
            {
                kind: "archive",
                archived: true,
                updatedAt: selection.updatedAt,
                turn: selection.cloudArchiveTurn,
            },
            boardRoute,
        );
        if (mode === "restore") {
            assert.equal(result.status, "confirmed");
            result = await restore(initial, boardRoute);
        }
        assert.equal(result.status, "pending");
        assert.equal((await initial.pending()).length, 1);
        if (mode !== "restore")
            assert.equal((await initial.snapshot()).recoveringSessions[0]?.threadId, id);
    }
    async function verify(undo) {
        if (mode === "lost") await initial.board.observeArchiveUndo(undo.generation, id);
        else if (mode === "restore") await initial.card();
        else await synchronize(initial, folder, accountScope, app);
        assert.deepEqual(await initial.pending(), []);
        await checkReopen(open);
        const expected = mode === "failed" ? [["rejected", false]] : [["confirmed", true]];
        if (mode === "restore") expected.push(["confirmed", false]);
        assert.deepEqual(replies, expected);
        assert.deepEqual(revisions, mode === "restore" ? [1, 2] : [1]);
    }
    return { generation: initial.board.generation(), submit, verify };
}
