import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudActivity } from "../dist/extensions/cloud-activity.js";
import { cloudWorld } from "../dist/extensions/desktop/cloud.js";
import { createDesktopConnection } from "../dist/extensions/desktop/connection.js";
import { encodeCloudCardId } from "../dist/extensions/desktop/identity.js";
import { createCloudBoard } from "../dist/runtime/board/authority/ports/window.js";
import { sessionRevision } from "../dist/ui/session.js";
import { entry, workspace } from "./session-directory.mjs";

const id = "00000000-0000-4000-8000-000000000010",
    prompt = "00000000-0000-4000-8000-000000000011",
    next = "00000000-0000-4000-8000-000000000012";
const owner = workspace("synthetic");
const scope = owner.accountScope;
const cid = encodeCloudCardId(scope, id);
const hostId = `chatgpt:${owner.accountId}:${owner.userId}`;
const base = {
    accountScope: scope,
    states: { review: "Review", blocked: "Blocked", deferred: "Deferred", in_progress: "Progress" },
    sessions: [],
    archivedSessions: [],
    recoveringSessions: [],
};
function detail(mode, kind) {
    const origin = mode === "work" ? "tpp" : null;
    const raw = {
        conversation_id: id,
        conversation_origin: origin,
        create_time: 10,
        update_time: 20,
        is_archived: false,
        current_node: "reply",
        mapping: {
            prompt: {
                parent: null,
                message: { id: prompt, author: { role: "user" }, create_time: 10 },
            },
            reply: {
                parent: "prompt",
                message: {
                    id: "reply",
                    author: { role: "assistant" },
                    status: "finished_successfully",
                    end_turn: true,
                    channel: "final",
                    content: { content_type: "text", parts: ["fixture"] },
                    create_time: 19,
                    update_time: 20,
                    metadata: {},
                },
            },
        },
    };
    const end = raw.mapping.reply.message;
    if (kind === "busy") raw.async_status = 7;
    if (kind === "next" || kind === "finish") {
        raw.current_node = "next";
        raw.update_time = 24;
        raw.mapping.next = {
            parent: "reply",
            message: { id: next, author: { role: "user" }, create_time: 24 },
        };
        if (kind === "next") raw.async_status = 3;
        if (kind === "finish") {
            raw.current_node = "final";
            raw.update_time = 30;
            raw.mapping.final = {
                parent: "next",
                message: { ...end, id: "final", update_time: 30 },
            };
        }
    }
    return raw;
}
const query = (data) => ({
    queryKey: ["chatgpt-conversation", id],
    state: { data, status: "success", fetchStatus: "idle", isInvalidated: false },
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBoardAuthority } from "../dist/runtime/board/authority/ports/host.js";
import { saveCloudWorkspace } from "../dist/runtime/board/authority/storage.js";

const channel = "codex-enhancer:cloud-board-records";
function session(root, mode) {
    const { cloud, storage } = createBoardAuthority(root, "official"),
        doc = {},
        records = storage.get(channel),
        state = { kind: "review", dispatch: 0 };
    const access = (value) => records(async () => owner, value, undefined, doc);
    const no = () => {
        throw Error("unexpected");
    };
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        send: no,
        sidebar: (cmd) =>
            cloud.desktop(
                cmd,
                async (script) => {
                    if (cmd.kind === "context" || script.endsWith('({"kind":"context"});})()'))
                        return owner;
                    const v = detail(mode, state.kind);
                    const row = {
                        ...entry(id, mode),
                        hostId,
                        sourceUpdatedAt: v.update_time,
                        asyncStatus: v.async_status,
                    };
                    const catalog = {
                        readStatus: async () => ({
                            hosts: [{ hostId, revision: 1, isComplete: true }],
                        }),
                        readPage: async (opts) => {
                            assert.equal(opts.sourceHistory, false);
                            return { entries: [row], nextCursor: null };
                        },
                    };
                    if (cmd.action === "open") {
                        state.dispatch++;
                        return null;
                    }
                    if (cmd.action === "change") {
                        state.dispatch++;
                        return { status: "rejected", message: "unexpected native write" };
                    }
                    assert(["client-directory", "read"].includes(cmd.action));
                    return cloudWorld(
                        cmd,
                        {
                            queryClient: {
                                getQueryCache: () => ({
                                    getAll: () => (state.kind === "missing" ? [] : [query(v)]),
                                }),
                            },
                        },
                        no,
                        () => {},
                        no,
                        catalog,
                        () => true,
                        () =>
                            state.kind === "page"
                                ? { id, activity: cloudActivity(detail(mode, "next"), true) }
                                : undefined,
                    );
                },
                doc,
            ),
    });
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: access,
        save: access,
        readConfirmation: async () => undefined,
    });
    const step = async (k) => {
        state.kind = k;
        const snap = await board.snapshot(base, true, true);
        return {
            snap,
            card: snap.sessions[0],
            projection: snap.sessions[0]?.state ?? (snap.recoveringSessions[0] ? "R" : "none"),
        };
    };
    return { board, step, state, read: async () => (await access(scope))[cid] };
}
const actions = ["verify", "note", "priority", "defer", "open", "archive", "rename"];
async function attempt(board, op, latest, old) {
    const form = sessionRevision(latest);
    switch (op) {
        case "verify":
            return board.verifyEdit(cid);
        case "note":
            return board.edit(base, { ...form, intent: "save-note", note: "synthetic" }, true);
        case "priority":
            return board.priority(cid, {
                ...latest.priorityRevision,
                kind: "cloud",
                accountScope: scope,
                value: "high",
            });
        case "defer":
            return board.edit(base, { ...form, intent: "defer" }, true);
        case "open":
            return board.open(cid);
        default: {
            const change =
                op === "archive"
                    ? {
                          kind: "archive",
                          archived: true,
                          turn: old.cloudArchiveTurn,
                          updatedAt: old.updatedAt,
                      }
                    : { kind: "rename", previousTitle: old.title, title: "fixture2" };
            const result = await board
                .changeConversation(old, change, next)
                .catch(() => ({ status: "rejected" }));
            assert.equal(result.status, "rejected");
        }
    }
}
async function verifyAction(mode, event, op) {
    const dir = mkdtempSync(join(tmpdir(), "client-actions-"));
    try {
        saveCloudWorkspace(dir, scope, true);
        const { board, step, state, read } = session(dir, mode);
        const old = await step("review");
        const latest = await step(["missing", "current"].includes(event) ? "next" : event);
        const current = await step(
            event === "missing" ? "missing" : event === "current" ? "next" : "review",
        );
        assert.equal(current.snap.recoveringSessions.length, 0);
        assert.equal(current.card.canArchive, false);
        assert.equal(current.projection, event === "finish" ? "review" : "in_progress");
        const initial = await read();
        await attempt(board, op, latest.card, old.card);
        const saved = await session(dir, mode).read();
        assert.deepEqual(saved.execution, initial.execution);
        assert.equal(state.dispatch, op === "open" ? 1 : 0);
        assert.equal(
            saved.version,
            initial.version + Number(["note", "defer", "priority"].includes(op)),
        );
        if (op === "note") assert.equal(saved.note, "synthetic");
        if (op === "priority") assert.equal(saved.priority, "high");
        if (op === "defer") assert.equal(saved.cloudChoice, "deferred");
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}
for (const mode of ["chat", "work"]) {
    for (const event of ["page", "missing", "next", "finish", "current"]) {
        test(`${mode} preserves local management and rejects stale native forms after ${event}`, async () => {
            for (const op of actions) {
                await verifyAction(mode, event, op);
            }
        });
    }
}

for (const mode of ["chat", "work"]) {
    test(`${mode} cannot regain a contradicted archive receipt by replaying its cached terminal after restart`, async (t) => {
        const dir = mkdtempSync(join(tmpdir(), "client-busy-"));
        t.after(() => rmSync(dir, { recursive: true, force: true }));
        saveCloudWorkspace(dir, scope, true);
        const original = session(dir, mode);
        const old = (await original.step("review")).card;
        assert.ok(old.canArchive);
        const busy = (await original.step("busy")).card;
        assert.equal(busy.canArchive, false);
        await attempt(original.board, "note", busy, old);
        const reopened = session(dir, mode);
        const replay = (await reopened.step("review")).card;
        assert.equal(replay.note, "synthetic");
        assert.equal(replay.cloudExecution, undefined);
        assert.equal(replay.canArchive, false);
        await attempt(reopened.board, "archive", replay, replay);
        assert.equal(reopened.state.dispatch, 0);
        const fresh = (await reopened.step("finish")).card;
        assert.equal(fresh.canArchive, true);
    });
}
