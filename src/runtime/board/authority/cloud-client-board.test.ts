import assert from "node:assert/strict";
import { test } from "node:test";
import { type CloudConversation, cloudConversation } from "../../../extensions/cloud-directory.js";
import type { ClientDirectory } from "../../../extensions/desktop/cloud-client-data.js";
import { createDesktopConnection } from "../../../extensions/desktop/connection.js";
import { encodeCloudCardId } from "../../../extensions/desktop/identity.js";
import type { CardRecord } from "../../../extensions/records.js";
import type { BoardService, RecoveringSession } from "../../../extensions/service.js";
import { cloudIssue } from "../../../i18n/wire/cloud.js";
import { serviceHistoryIssue } from "../../../i18n/wire/serviceHistory.js";
import type { BoardSession } from "../../../ui/session.js";
import type { CloudConfirmation } from "../cloud-confirmation.js";
import { type CloudBoardPorts, createCloudBoard, withCloudBoard } from "./cloud-board.js";
import type { PendingCloudWrite } from "./cloud-write-journal.js";

const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
const base = {
    accountScope: owner.accountScope,
    states: { review: "Review", in_progress: "Running", deferred: "Deferred" },
    sessions: [] as BoardSession[],
    recoveringSessions: [] as RecoveringSession[],
    archivedSessions: [] as BoardSession[],
};
const thread = "00000000-0000-4000-8000-000000000001";
const summary = cloudConversation({
    id: thread,
    title: "Work",
    update_time: 20,
    conversation_origin: "tpp",
    is_archived: false,
});
const complete = cloudConversation(
    {
        conversation_id: thread,
        title: "Work",
        update_time: 20,
        conversation_origin: "tpp",
        is_archived: false,
        current_node: "reply",
        mapping: {
            prompt: {
                parent: null,
                message: {
                    id: "00000000-0000-4000-8000-000000000002",
                    author: { role: "user" },
                    create_time: 10,
                },
            },
            reply: {
                parent: "prompt",
                message: {
                    id: "reply",
                    author: { role: "assistant" },
                    status: "finished_successfully",
                    end_turn: true,
                    content: { parts: ["private"] },
                    update_time: 20,
                },
            },
        },
    },
    true,
);
function fixture(
    readConfirmation = async (): Promise<CloudConfirmation | undefined> => undefined,
    checkSave?: (id: string) => void,
    pendingWrites?: CloudBoardPorts["pendingWrites"],
    submitted?: CloudConversation["activity"],
) {
    const records: Record<string, CardRecord> = {};
    let directory: ClientDirectory = {
        coverage: "local",
        conversations: [summary],
        projects: [],
        conflicts: [],
        issues: [],
    };
    const calls: string[] = [];
    let scans = 0;
    let enabled = true;
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {
            assert.fail();
        },
        async sidebar(command) {
            if (command.kind === "context") return owner;
            assert.equal(command.kind, "cloud");
            calls.push(command.action);
            if (
                submitted &&
                (command.action === "submitted-activity" || command.action === "loaded-activity")
            )
                return submitted;
            assert.equal(command.action, "read");
            return directory.conversations.find((row) => row.id === command.id);
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => (enabled ? owner : undefined),
        ...(pendingWrites && { pendingWrites }),
        readConfirmation,
        load: async () => records,
        save: async ({ record, id }) => {
            checkSave?.(id);
            records[id] = record;
        },
        readClientDirectory: async () => {
            scans++;
            return structuredClone(directory);
        },
    });
    return {
        board,
        calls,
        scans: () => scans,
        records,
        disable() {
            enabled = false;
            board.sync();
        },
        announce(hint: Partial<ClientDirectory>) {
            Object.assign(directory, hint);
        },
        rows(...conversations: CloudConversation[]) {
            directory = { ...directory, coverage: "local", conversations };
        },
        offline() {
            directory = { ...directory, coverage: "offline", conversations: [] };
        },
        snapshot: () => board.snapshot(base, true, true),
    };
}

test("retired ChatGPT project requests cannot look up targets, dispatch moves or touch the native directory", async () => {
    const { board, snapshot, calls, records, scans } = fixture();
    const [card] = (await snapshot()).sessions;
    assert(card);
    const request = withCloudBoard(
        board,
        {} as BoardService,
        async () => assert.fail("unexpected fallback"),
        "board",
    );
    const input = {
        id: card.id,
        sectionVersion: card.sectionVersion,
        projectId: "g-p-new",
        previousProjectId: null,
    };
    for (const path of ["/api/cloud-project-targets", "/api/cloud-project-move"]) {
        await assert.rejects(request(path, input), { message: cloudIssue.unavailable });
    }
    assert.equal("projectTargets" in board, false);
    const change = {
        kind: "project",
        projectId: input.projectId,
        previousProjectId: null,
    } as unknown as Parameters<typeof board.changeConversation>[1];
    assert.equal((await board.changeConversation(card, change, "board")).status, "rejected");
    assert.deepEqual(calls, []);
    assert.equal(scans(), 1);
    assert.deepEqual(records, {});
});

test("a previous host's pending project move never hides a live session or triggers verification", async () => {
    const historical = {
        id: thread,
        change: { kind: "project", projectId: "g-p-old", previousProjectId: null },
    };
    const { snapshot, calls } = fixture(undefined, undefined, async () => [
        historical as unknown as PendingCloudWrite,
    ]);
    for (let pass = 0; pass < 2; pass++) {
        const visible = await snapshot();
        assert.equal(visible.sessions[0]?.threadId, thread);
        assert.deepEqual(visible.recoveringSessions, []);
    }
    assert.deepEqual(calls, []);
});

test("client summaries are manageable before loading and after losing detail", async () => {
    const { snapshot, board, calls, rows, records, offline } = fixture();
    const cold = await snapshot();
    assert.equal(cold.sessions[0]?.state, "review");
    assert.equal(cold.sessions[0]?.canArchive, true);
    assert.equal(cold.sessions[0]?.cloudStatus, undefined);
    assert.equal(cold.sessions[0]?.archiveReason, undefined);
    assert.deepEqual(cold.recoveringSessions, []);
    assert.deepEqual(calls, []);
    rows(complete);
    await board.observeInBackground();
    const ready = await snapshot();
    assert.deepEqual(ready.recoveringSessions, []);
    const card = ready.sessions[0];
    assert(card);
    assert.equal(card.state, "review");
    assert.equal(card.canArchive, true);
    assert.equal(card.archiveReason, undefined);
    assert.equal(Object.hasOwn(card, "canChangeCloudProject"), false);
    assert.deepEqual(calls, ["read"]);
    rows(summary);
    await board.verifyEdit(card.id);
    const stale = await snapshot();
    assert.equal(stale.sessions[0]?.state, "review");
    assert.equal(stale.sessions[0]?.canArchive, true);
    assert.deepEqual(stale.recoveringSessions, []);
    rows();
    assert.equal((await snapshot()).recoveringSessions.length, 1);
    offline();
    assert.deepEqual((await snapshot()).recoveringSessions, []);
    assert.equal(records[card.id]?.execution?.state, "review");
});

function nextClientTurn() {
    return cloudConversation(
        {
            conversation_id: thread,
            conversation_origin: "tpp",
            is_archived: false,
            async_status: 3,
            update_time: 30,
            current_node: "next",
            mapping: {
                next: {
                    parent: null,
                    message: { id: crypto.randomUUID(), author: { role: "user" }, create_time: 30 },
                },
            },
        },
        true,
    );
}

for (const resume of ["manual", "reconnect", "new turn", "timer"]) {
    test(`client turn retries slow down independently and allow ${resume} recovery`, async (context) => {
        context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
        const id = encodeCloudCardId(owner.accountScope, complete.id);
        let failures = 0;
        let unavailable = true;
        const { board, rows, offline, snapshot } = fixture(undefined, (target) => {
            if (target !== id || !unavailable) return;
            failures++;
            throw new Error("one record unavailable");
        });
        rows(complete);
        for (let poll = 0; poll < 8; poll++) await board.observeInBackground();
        const waiting = await board.snapshot(base, false, true);
        assert.deepEqual(
            waiting.sessions.map((card) => card.cloudSource),
            [],
        );
        assert.equal(waiting.recoveringSessions[0]?.id, id);
        assert.equal(failures, 2);
        assert.ok((waiting.recoveringSessions[0]?.retryAt ?? 0) > Date.now() / 1000);
        unavailable = false;
        if (resume === "timer") {
            context.mock.timers.tick(60_000);
            await board.observeInBackground();
        }
        if (resume === "new turn") {
            rows(nextClientTurn());
            await board.observeInBackground();
        }
        if (resume === "reconnect") {
            offline();
            await board.observeInBackground();
            rows(complete);
            await board.observeInBackground();
        }
        const ready =
            resume === "manual" ? await snapshot() : await board.snapshot(base, false, true);
        assert.deepEqual(ready.recoveringSessions, []);
        assert.equal(
            ready.sessions.find((card) => card.id === id)?.state,
            resume === "new turn" ? "in_progress" : "review",
        );
    });
}

test("after client reconnect both sessions return and client summaries permit archive", async () => {
    const { snapshot, board, records, rows, offline } = fixture();
    const sibling = cloudConversation({
        id: crypto.randomUUID(),
        conversation_origin: "tpp",
        title: "Other Work",
        is_archived: false,
    });
    rows(complete, sibling);
    const before = await snapshot();
    const work = before.sessions.find((item) => item.threadId === complete.id);
    const other = before.sessions.find((item) => item.threadId === sibling.id);
    assert.ok(work && other);
    assert.equal(work.cloudSource, "work");
    assert.equal(other.cloudSource, "work");
    assert.notEqual(work.id, other.id);
    const saved = structuredClone(records);
    offline();
    const disconnected = await snapshot();
    assert.deepEqual(disconnected.sessions, []);
    assert.deepEqual(disconnected.recoveringSessions, []);
    assert.deepEqual(disconnected.archivedSessions, []);
    assert.ok("cloudIssues" in disconnected);
    assert.deepEqual(disconnected.cloudIssues, [cloudIssue.offline]);
    await assert.rejects(board.verifyEdit(work.id));
    await assert.rejects(board.verifyEdit(other.id));
    rows(summary);
    const partial = await snapshot();
    assert.deepEqual(
        partial.sessions.map((item) => item.id),
        [work.id],
    );
    assert.deepEqual(partial.recoveringSessions, []);
    assert.equal(partial.sessions.find((item) => item.id === work.id)?.canArchive, true);
    await assert.rejects(board.verifyEdit(other.id));
    await board.verifyEdit(work.id);
    rows(sibling, complete);
    const current = await snapshot();
    assert.deepEqual(current.recoveringSessions, []);
    assert.deepEqual(current.sessions.map((item) => item.id).sort(), [work.id, other.id].sort());
    assert.equal(current.sessions.find((item) => item.id === other.id)?.canArchive, true);
    await board.verifyEdit(other.id);
    assert.deepEqual(records, saved);
});

test("Work reconnect invalidates the old form even when the session and version match", async () => {
    const { board, rows, snapshot, offline, records } = fixture();
    const row = { ...complete, origin: "tpp" as const };
    rows(row);
    const [old] = (await snapshot()).sessions;
    assert.ok(old?.sectionVersion);
    const { id, version, inputVersion, sectionVersion } = old;
    const saved = structuredClone(records);
    const write = (versionKey: string) =>
        board.edit(base, {
            id,
            version,
            inputVersion,
            sectionVersion: versionKey,
            intent: "save-note",
            note: "new note",
        });
    offline();
    assert.deepEqual((await snapshot()).sessions, []);
    await assert.rejects(write(sectionVersion));
    rows(row);
    const [fresh] = (await snapshot()).sessions;
    assert.ok(fresh?.sectionVersion);
    assert.equal(fresh.id, id);
    assert.equal(fresh.version, version);
    await assert.rejects(write(sectionVersion), { message: cloudIssue.updated });
    assert.deepEqual(records, saved);
    assert.notEqual(fresh.sectionVersion, old.sectionVersion);
    await write(fresh.sectionVersion);
    assert.equal(records[id]?.note, "new note");
});

test("a retired visit cannot publish a delayed client directory", async () => {
    const { snapshot, disable } = fixture();
    const pending = snapshot();
    disable();
    await assert.rejects(pending, { message: cloudIssue.boardWorkspace });
    assert.deepEqual(await snapshot(), base);
});

test("an older detail cannot replace a newer displayed Work turn when the user leaves its page", async () => {
    const { rows, board, records } = fixture();
    const next = "00000000-0000-4000-8000-000000000003";
    const running = cloudConversation(
        {
            conversation_id: thread,
            conversation_origin: "tpp",
            is_archived: false,
            async_status: 3,
            update_time: 30,
            current_node: "next",
            mapping: {
                first: {
                    parent: null,
                    message: { id: complete.activity?.turnId, author: { role: "user" } },
                },
                reply: { parent: "first", message: { id: "reply", author: { role: "assistant" } } },
                next: {
                    parent: "reply",
                    message: { id: next, author: { role: "user" }, create_time: 30 },
                },
            },
        },
        true,
    );
    async function observe(row: CloudConversation) {
        rows(row);
        await board.observeInBackground();
        const view = await board.snapshot(base, false);
        assert.equal(view.sessions.length + view.recoveringSessions.length, 1);
        return view;
    }
    const card = (await observe(complete)).sessions[0];
    assert(card);
    assert.equal(card.state, "review");
    assert.equal((await observe(running)).sessions[0]?.state, "in_progress");
    const latest = records[card.id];
    assert.equal(latest?.execution?.turnId, next);
    const stale = await observe(complete);
    assert.equal(stale.sessions[0]?.state, "in_progress");
    assert.equal((await board.snapshot(base, false, true)).sessions[0]?.canArchive, true);
    assert.ok(card.cloudArchiveTurn);
    await assert.rejects(
        board.changeConversation(
            card,
            { kind: "archive", archived: true, updatedAt: 20, turn: card.cloudArchiveTurn },
            crypto.randomUUID(),
        ),
        { message: cloudIssue.confirmationExpired },
    );
    await board.verifyEdit(card.id);
    assert.equal(records[card.id], latest);
    assert.equal((await observe(running)).sessions[0]?.state, "in_progress");
    assert.equal(records[card.id], latest);
});

test("the desktop window uses only the client directory for passive refresh, sorting and archive discovery", async () => {
    const { createCloudBoard } = await import("./ports/window.js");
    const calls: string[] = [];
    const records: Record<string, CardRecord> = {};
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {
            assert.fail();
        },
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            calls.push(command.action);
            assert.equal(command.action, "client-directory");
            return {
                coverage: "local",
                conversations: [
                    { ...complete, recordEvidence: { id: "receipt", since: 1, at: 20 } },
                ],
                projects: [],
                conflicts: [],
                issues: [],
            };
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => records,
        save: async (update) => {
            assert.equal(update.evidence, "receipt");
            records[update.id] = update.record;
        },
    });
    const ready = await board.snapshot(base, true, true);
    const card = ready.sessions[0];
    assert(card);
    await board.observeInBackground();
    await board.archivedPage(owner.accountScope);
    assert.deepEqual(calls, ["client-directory", "client-directory", "client-directory"]);
});

test("an archive receipt survives a missing client page without permitting unverified restore or transcript reads", async () => {
    const { rows, snapshot, board, calls } = fixture();
    rows({ ...summary, archived: true, archiveConfirmedAt: 120, transcriptLoaded: true });
    const loaded = (await snapshot()).archivedSessions[0];
    assert(loaded?.canRestore && loaded.canOpen);
    rows();
    const receipt = (await snapshot()).archivedSessions[0];
    assert.equal(receipt?.archiveConfirmedAt, 120);
    assert.equal(receipt.canRestore, false);
    assert.equal(receipt.canOpen, false);
    await assert.rejects(board.archiveTranscript(receipt.id), {
        message: cloudIssue.sessionPending,
    });
    assert.deepEqual(calls, []);
    rows(summary);
    const restored = await snapshot();
    assert.deepEqual(restored.archivedSessions, []);
    assert.equal(restored.sessions[0]?.id, receipt.id);
});

test("Work rejects an old first-send callback after reconnecting the same account", async () => {
    const { board, rows, snapshot, offline } = fixture();
    rows();
    await snapshot();
    const old = board.generation();
    assert.ok(old);
    offline();
    await board.observeInBackground();
    assert.equal(board.generation(), undefined);
    rows();
    await board.observeInBackground();
    const draft = {
        mode: "work" as const,
        projectId: null,
        draftId: `local-work:${crypto.randomUUID()}`,
    };
    assert.equal(board.followSubmission(old, summary.id, draft), false);
    assert.deepEqual((await snapshot()).recoveringSessions, []);
    const current = board.generation();
    assert.ok(current && current !== old);
    assert.equal(board.followSubmission(current, summary.id, draft), true);
    assert.equal((await board.snapshot(base, false)).recoveringSessions.length, 1);
});

test("a delayed peer confirmation cannot rename a reconnected client's card", async () => {
    let resolve!: (value: CloudConfirmation) => void;
    const confirmation = new Promise<CloudConfirmation>((done) => {
        resolve = done;
    });
    const { board, rows, offline, snapshot } = fixture(() => confirmation);
    rows(complete);
    const original = (await snapshot()).sessions[0];
    assert.ok(original);
    const pending = board.receiveConfirmation(1);
    offline();
    await snapshot();
    rows(complete);
    const current = (await snapshot()).sessions[0];
    assert.ok(current);
    resolve({ revision: 1, row: { ...complete, title: "Expired" } });
    await pending;
    assert.equal((await board.snapshot(base, false)).sessions[0]?.title, original.title);
    assert.equal(current.id, original.id);
    assert.notEqual(current.sectionVersion, original.sectionVersion);
    const edit = ({ id, version, inputVersion, sectionVersion }: BoardSession) =>
        board.edit(base, {
            id,
            version,
            inputVersion,
            sectionVersion,
            intent: "save-note",
            note: "new",
        });
    await assert.rejects(edit(original), { message: cloudIssue.updated });
    assert.equal((await edit(current)).session.note, "new");
});

test("idle timer skips full directory reads, but native events and bounded reconciliation still work", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { board, scans, rows } = fixture();
    await board.observeInBackground("timer");
    for (let i = 0; i < 7; i++) {
        t.mock.timers.tick(4000);
        await board.observeInBackground("timer");
    }
    assert.equal(scans(), 1);
    rows(complete);
    await board.observeInBackground();
    assert.equal(scans(), 2);
    assert.equal((await board.snapshot(base, false, true)).sessions[0]?.canArchive, true);
    rows(summary);
    t.mock.timers.tick(32000);
    await board.observeInBackground("timer");
    assert.equal(scans(), 3);
    assert.equal((await board.snapshot(base, false, true)).sessions[0]?.canArchive, true);
});

test("old management records without source evidence cannot attach to Work by ID alone", async () => {
    const { snapshot, records, rows, board } = fixture();
    const key = encodeCloudCardId(owner.accountScope, thread);
    const old = { note: "unverified private note", version: 7, inputVersion: 1 };
    records[key] = old;
    rows(complete);
    const view = await snapshot();
    assert.equal(view.sessions.length, 0);
    assert(!JSON.stringify(view).includes(old.note));
    await board.observeInBackground();
    assert.deepEqual(records[key], old);
    await assert.rejects(board.verifyEdit(key));
});

test("ordinary board reads and archive openings reuse the current directory until an event, refresh, timeout or disconnect", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { board, scans, rows, calls, snapshot } = fixture();
    const native = {
        desktopSnapshot: async () => base,
        snapshot: () => base,
        accountScope: () => owner.accountScope,
        cloudAccount: () => owner,
    } as unknown as BoardService;
    const request = withCloudBoard(
        board,
        native,
        async (path) => assert.equal(path, "/api/refresh"),
        "route",
    );
    const history = () =>
        request("/api/cloud-archive-page", { accountScope: owner.accountScope, next: false });
    const [initial] = (await snapshot()).sessions;
    assert(initial?.accessId);
    for (let frame = 0; frame < 8; frame++) {
        await request("/api/sessions");
        await history();
    }
    assert.equal(scans(), 1);
    assert.deepEqual(calls, []);
    rows({ ...summary, title: "event" });
    await Promise.all(Array.from({ length: 8 }, () => board.observeInBackground()));
    assert.equal(scans(), 2);
    assert.equal((await board.snapshot(base, false, true)).sessions[0]?.title, "event");
    t.mock.timers.tick(31000);
    await history();
    assert.equal(scans(), 3);
    await request("/api/refresh", {});
    assert.equal(scans(), 4);
    board.clientDisconnected();
    const disconnected = await board.snapshot(base, false, true);
    assert.deepEqual(disconnected.sessions, []);
    assert.deepEqual(disconnected.archivedSessions, []);
    await board.observeInBackground();
    assert.equal(scans(), 5);
    const [fresh] = (await board.snapshot(base, false, true)).sessions;
    assert.equal(fresh?.id, initial.id);
    assert.notEqual(fresh?.accessId, initial.accessId);
});

test("Work checks a bound turn after 120 seconds and coalesces duplicate wakeups", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { board, scans, rows, records } = fixture();
    const turnId = complete.activity?.turnId;
    assert(turnId);
    const running = {
        turnId,
        promptAt: 10,
        ancestors: [],
        replyAt: null,
        phase: {
            turnId,
            terminal: false,
            state: "in_progress" as const,
            reason: "running",
            key: "start",
            at: 10,
        },
    };
    rows({ ...summary, activity: running, checkingTurn: true, running: true });
    let publications = 0;
    board.subscribe(() => publications++);
    const view = async () => {
        const [card] = (await board.snapshot(base, false, true)).sessions;
        assert(card);
        return [
            card.state,
            card.cloudExecution,
            records[card.id]?.version,
            card.manual,
            card.canArchive,
            !!card.cloudArchiveTurn,
            publications,
        ];
    };
    await board.observeInBackground();
    assert.deepEqual(await view(), ["in_progress", "in_progress", 1, false, true, true, 1]);
    t.mock.timers.tick(121000);
    await board.observeInBackground("timer");
    rows(complete);
    t.mock.timers.tick(4000);
    await Promise.all(Array.from({ length: 8 }, () => board.observeInBackground("timer")));
    assert.equal(scans(), 3);
    assert.deepEqual(await view(), ["review", "review", 2, false, true, true, 2]);
    await board.observeInBackground();
    t.mock.timers.tick(4000);
    await board.observeInBackground("timer");
    assert.equal(scans(), 4);
    assert.deepEqual(await view(), ["review", "review", 2, false, true, true, 2]);
});

test("cloud captions require explicit facts and keep pending replies separate from archive access", async () => {
    const { rows, snapshot, records } = fixture();
    const turnId = crypto.randomUUID();
    const pending = { turnId, pendingReply: "final", phase: null, replyAt: null };
    const states: [Partial<CloudConversation>, string | undefined][] = [
        [{}, undefined],
        [{ activity: null }, undefined],
        [{ detailBehind: true }, cloudIssue.detailBehind],
        [{ activity: pending }, cloudIssue.pendingReply],
        [{ activity: { ...pending, checkingReply: true } }, cloudIssue.checkingReply],
        [{ phaseConflict: "branch" }, cloudIssue.phaseConflict],
    ];
    for (const [data, caption] of states) {
        rows({ ...summary, ...data });
        const [card] = (await snapshot()).sessions;
        assert(card);
        assert.deepEqual(
            [
                card.cloudStatus,
                card.cloudExecution,
                card.canArchive,
                card.manual,
                card.version,
                records[card.id],
            ],
            [caption, undefined, true, false, 0, undefined],
        );
    }
    rows(complete);
    const [ended] = (await snapshot()).sessions;
    assert.equal(ended?.cloudStatus, serviceHistoryIssue.completed);
});

test("native Undo wakes only its original visit and requires a matching live active row", async () => {
    const { board, rows, snapshot, calls } = fixture();
    rows({ ...summary, archived: true });
    const [archive] = (await snapshot()).archivedSessions;
    assert(archive);
    const generation = board.generation();
    await board.observeArchiveUndo("expired", summary.id);
    assert.deepEqual(calls, []);
    await board.observeArchiveUndo(generation, summary.id);
    assert.equal((await board.snapshot(base, false, true)).archivedSessions[0]?.id, archive.id);
    rows(summary);
    await board.observeArchiveUndo(generation, summary.id);
    assert.equal((await board.snapshot(base, false, true)).sessions[0]?.id, archive.id);
    assert.deepEqual(calls, ["read", "read"]);
});

for (const order of [
    "draft",
    "hint-first",
    "hint-after",
    "native-branch",
    "native-hint-first",
] as const)
    test(`a confirmed first send is visible read-only before local indexing (${order})`, async () => {
        const turnId = complete.activity?.turnId;
        assert(turnId);
        const running = {
            turnId,
            promptAt: 10,
            ancestors: [],
            replyAt: null,
            phase: {
                turnId,
                terminal: false,
                state: "in_progress" as const,
                reason: "running",
                key: "start",
                at: 10,
            },
        };
        const { board, records, snapshot, rows, calls, offline, announce } = fixture(
            undefined,
            undefined,
            undefined,
            running,
        );
        rows();
        await snapshot();
        const generation = board.generation();
        assert(generation);
        const draft = {
            mode: "work" as const,
            projectId: null,
            draftId: `local-chatgpt:${crypto.randomUUID()}`,
        };
        const hint = () =>
            board.followTurn(
                generation,
                { ...owner, threadId: summary.id },
                { turnId, terminal: false },
            );
        const branch = order === "native-branch" || order === "native-hint-first";
        if (branch) {
            if (order === "native-hint-first") {
                hint();
                await board.observeInBackground();
                assert.equal(calls.length, 0);
            }
            announce({
                nativeSubmission: { id: summary.id, mode: "work", projectId: null, turnId },
            });
        } else {
            if (order === "hint-first") hint();
            board.followSubmission(generation, summary.id, draft);
            if (order === "hint-after") hint();
        }
        await board.observeInBackground();
        const live = await snapshot();
        const card = live.sessions[0];
        assert(calls.includes(branch ? "loaded-activity" : "submitted-activity"));
        assert(card);
        assert.equal(records[card.id]?.execution?.state, "in_progress");
        assert.equal(card.state, "in_progress");
        assert.equal(card.cloudExecution, "in_progress");
        assert.equal(card.canOpen, false);
        assert.equal(card.canArchive, false);
        assert.equal(card.readOnly, true);
        assert.equal(card.canRename, false);
        assert.equal(card.sessionLink, undefined);
        assert.equal(card.cloudArchiveTurn, undefined);
        await assert.rejects(board.verifyEdit(card.id), { message: cloudIssue.newDraft });
        await assert.rejects(board.open(card.id), { message: cloudIssue.newDraft });
        assert.equal(live.recoveringSessions.length, 0);
        rows({ ...summary, origin: "unsupported" });
        const conflict = await snapshot();
        assert.equal(conflict.sessions.length, 0);
        assert.equal(conflict.recoveringSessions.length, 1);
        await assert.rejects(board.verifyEdit(card.id));
        assert.equal(records[card.id]?.cloudOrigin, "tpp");
        rows({ ...summary, running: true, activity: running });
        const indexed = await snapshot();
        assert.equal(indexed.sessions.length, 1);
        assert.equal(indexed.sessions[0]?.id, card.id);
        assert.equal(indexed.sessions[0]?.canOpen, true);
        assert.equal(indexed.sessions[0]?.readOnly, false);
        assert.equal(indexed.sessions[0]?.state, "in_progress");
        rows(complete);
        assert.equal((await snapshot()).sessions[0]?.state, "review");
        const saved = structuredClone(records);
        offline();
        const disconnected = await snapshot();
        assert.deepEqual(disconnected.sessions, []);
        assert.deepEqual(disconnected.recoveringSessions, []);
        assert.deepEqual(disconnected.archivedSessions, []);
        assert.ok("cloudIssues" in disconnected);
        assert.deepEqual(disconnected.cloudIssues, [cloudIssue.offline]);
        await assert.rejects(board.verifyEdit(card.id));
        await assert.rejects(board.open(card.id));
        assert.deepEqual(records, saved);
        rows(complete);
        const restored = await snapshot();
        assert.equal(restored.sessions.length, 1);
        assert.equal(restored.sessions[0]?.id, card.id);
        assert.equal(restored.sessions[0]?.state, "review");
        assert.deepEqual(records, saved);
    });

test("projecting an explicitly missing session and project title preserves a later literal name", async () => {
    const { rows, snapshot, announce } = fixture();
    const projectId = "g-p-one";
    const missing = { ...complete, projectId, title: "未命名会话", titleMissing: true as const };
    const project = { id: projectId, title: "未命名项目" };
    rows(missing);
    const placeholder = { ...project, titleMissing: true as const };
    announce({ projects: [placeholder] });
    const [before] = (await snapshot()).sessions;
    assert.partialDeepStrictEqual(before, { titleMissing: true, cloudProjectMissing: true });
    rows({ ...complete, projectId, title: missing.title });
    announce({ projects: [project] });
    const [after] = (await snapshot()).sessions;
    assert.ok(after && before);
    assert.equal(before.id, after.id);
    assert.equal(before.state, after.state);
    assert.equal(before.title, after.title);
    assert.equal(before.cloudProject, after.cloudProject);
    assert.equal(Object.hasOwn(after, "titleMissing"), false);
    assert.equal(Object.hasOwn(after, "cloudProjectMissing"), false);
});

test("a pending same-name rename settles only after reading a literal title", async () => {
    const missing = { ...complete, titleMissing: true as const, title: "未命名会话" };
    const change = { kind: "rename" as const, title: missing.title, previousTitle: missing.title };
    const { rows, snapshot } = fixture(undefined, undefined, async () => [
        { id: missing.id, change, retryAt: Date.now() + 15000 },
    ]);
    rows(missing);
    const waiting = await snapshot();
    assert.equal(waiting.sessions.length, 0);
    assert.equal(waiting.recoveringSessions[0]?.titleMissing, true);
    rows({ ...complete, title: missing.title });
    const settled = await snapshot();
    assert.equal(settled.sessions.length, 1);
    assert.equal(settled.sessions[0]?.title, missing.title);
    assert.equal(settled.sessions[0]?.titleMissing, undefined);
    assert.equal(settled.recoveringSessions.length, 0);
});
