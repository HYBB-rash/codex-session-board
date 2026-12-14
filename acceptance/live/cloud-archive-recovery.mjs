import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { accountKey } from "../../dist/extensions/desktop/identity.js";
import { createBoardAuthority } from "../../dist/runtime/board/authority/ports/host.js";
import { createCloudBoard } from "../../dist/runtime/board/authority/ports/window.js";
import {
    cloudWorkspaceScope,
    saveCloudWorkspace,
} from "../../dist/runtime/board/authority/storage.js";
import { sessionRevision } from "../../dist/ui/session.js";

function simulateHistory(id) {
    const { lab } = window;
    const api = lab.load("Kwur").Request;
    lab.scans = [];
    Object.defineProperty(api, "safeGet", {
        configurable: true,
        value: async (path, args) => {
            if (path === "/gizmos/snorlax/sidebar") return { items: [], cursor: null };
            if (path !== "/conversations" || id !== lab.row.threadId)
                throw Error("unexpected request");
            const { is_archived, offset, limit } = args.parameters.query;
            lab.scans.push(is_archived);
            const items = is_archived
                ? []
                : [
                      {
                          id,
                          conversation_origin: lab.row.conversationOrigin,
                          title: lab.row.displayTitle,
                          update_time: lab.row.sourceUpdatedAt,
                          is_archived: false,
                      },
                  ];
            return { items, offset, limit, total: items.length };
        },
    });
}

export function archiveRecovery(app, owner, id, mode) {
    const folder = mkdtempSync(join(process.env.HOME, "archive-reply-"));
    const accountScope = cloudWorkspaceScope(accountKey(owner));
    const base = { accountScope, states: { review: 1, blocked: 1 }, sessions: [] };
    saveCloudWorkspace(folder, accountScope, true);
    const replies = [];
    const revisions = [];
    function open() {
        const { cloud, storage } = createBoardAuthority(folder, "desktop", {
            confirmation: (revision) => revisions.push(revision),
            recordsChanged() {},
        });
        const document = {};
        const records = storage.get("codex-enhancer:cloud-board-records");
        const access = (input) => records(async () => owner, input, undefined, document);
        const pending = () => cloud.pending(accountScope, async () => owner);
        const desktop = {
            context: async () => owner,
            cloud(command) {
                return cloud.desktop(
                    { ...owner, ...command, kind: "cloud" },
                    async (script) => {
                        const result = await app.evaluate(script);
                        if (command.action === "change") {
                            replies.push([result.status, result.row?.archived]);
                            throw Error("Dropped completed archive response");
                        }
                        return result;
                    },
                    document,
                );
            },
        };
        const board = createCloudBoard(desktop, {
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
    const initial = open();
    async function submit(boardRoute) {
        await initial.place("review");
        const selection = await initial.card();
        const result = await initial.board.changeConversation(
            selection,
            {
                kind: "archive",
                archived: true,
                updatedAt: selection.updatedAt,
                turn: selection.cloudArchiveTurn,
            },
            boardRoute,
        );
        assert.equal(result.status, "pending");
        assert.equal((await initial.pending()).length, 1);
        assert.equal((await initial.snapshot()).recoveringSessions[0]?.threadId, id);
    }
    async function verify({ generation, id: target }) {
        assert.equal(target, id);
        if (mode === "sync") {
            await app.call(simulateHistory, id);
            try {
                await initial.synchronize();
                for (let i = 0; i < 100; i++) {
                    const progress = (await initial.snapshot()).cloudSync;
                    if (progress?.state !== "running") {
                        assert.equal(progress?.state, "read", JSON.stringify(progress));
                        break;
                    }
                    await new Promise((resolve) => setTimeout(resolve, 25));
                }
                assert.deepEqual(await app.evaluate("window.lab.scans"), [false, true]);
            } finally {
                await app.evaluate('delete window.lab.load("Kwur").Request.safeGet');
            }
        } else await initial.board.observeArchiveUndo(generation, id);
        assert.deepEqual(await initial.pending(), []);
        const reopened = open();
        const restored = await reopened.card();
        assert(restored.manual && restored.state === "review" && restored.note === "kept");
        await reopened.place("blocked");
        assert.equal((await reopened.card()).state, "blocked");
        assert.deepEqual(await reopened.pending(), []);
        assert.deepEqual(replies, [["confirmed", true]]);
        assert.deepEqual(revisions, [1]);
    }
    return { generation: initial.board.generation(), submit, verify };
}
