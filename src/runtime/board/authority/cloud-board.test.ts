import assert from "node:assert/strict";
import { test } from "node:test";
import {
    type CloudConversation,
    type CloudDirectory,
    type CloudHistoryWindow,
    cloudConversation,
    cloudHistoryWindow,
    cloudProjectKey,
} from "../../../extensions/cloud-directory.js";
import {
    type CloudChange,
    confirmCloudMutation,
} from "../../../extensions/desktop/cloud-mutation.js";
import {
    createDesktopConnection,
    nativeRequestTimeoutMs,
} from "../../../extensions/desktop/connection.js";
import { isThreadId, type ThreadId } from "../../../extensions/desktop/identity.js";
import type { CardRecord } from "../../../extensions/records.js";
import type { BoardService, RecoveringSession } from "../../../extensions/service.js";
import { type BoardSession, sessionRevision } from "../../../ui/session.js";
import { groupSessionColumns } from "../../../ui/sorting.js";
import type { CloudCatalogueSnapshot } from "../cloud-catalog-store.js";
import type { CloudConfirmation } from "../cloud-confirmation.js";
import { createTaskSidebarBoard } from "../task-sidebar.js";
import { createCloudBoard, withCloudBoard } from "./cloud-board.js";
import type { PendingCloudWrite } from "./cloud-write-journal.js";

function deferredCatalog() {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const local: BoardSession = {
        id: "native",
        title: "Native session",
        source: "codex",
        state: "review",
        updatedAt: 1,
        version: 0,
        inputVersion: 0,
        sectionVersion: "native",
        note: "",
    };
    const base = {
        accountScope: owner.accountScope,
        states: { review: "Review" },
        sessions: [local],
    };
    let complete!: (directory: CloudDirectory) => void;
    const directory = new Promise<CloudDirectory>((resolve) => {
        complete = resolve;
    });
    let reads = 0;
    let enabled = true;
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            if (command.action === "history") return { rows: [], nextOffset: null };
            assert.equal(command.action, "directory");
            reads++;
            return directory;
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => (enabled ? owner : undefined),
        load: async () => ({}),
        async save() {},
    });
    const conversations = [
        { is_archived: false, conversation_origin: null },
        {
            is_archived: false,
            conversation_origin: "tpp",
        },
    ].map((row, index) =>
        cloudConversation({ ...row, id: `00000000-0000-4000-8000-00000000006${index}` }),
    );
    return {
        board,
        base,
        owner,
        reads: () => reads,
        disable: () => {
            enabled = false;
        },
        resolve: () => complete({ conversations, projects: [], issues: [], conflicts: [] }),
    };
}

test("native cards render during the initial cloud read and manual refresh joins the same scan", async () => {
    const { board, base, reads, resolve } = deferredCatalog();
    let unsubscribe!: () => void;
    const published = new Promise<void>((done) => {
        unsubscribe = board.subscribe(done);
    });
    try {
        const visible = await Promise.race([
            board.snapshot(base, false),
            new Promise<null>((done) => setImmediate(() => done(null))),
        ]);
        assert(visible, "the native snapshot waited for the cloud directory");
        assert.deepEqual(visible.sessions, base.sessions);
        assert("cloudLoading" in visible && visible.cloudLoading);
        assert.equal(reads(), 1);
        const refresh = board.snapshot(base, true);
        assert.equal(reads(), 1);
        resolve();
        await published;
        const settled = await refresh;
        assert.deepEqual(
            settled.sessions.map(({ source, cloudSource }) => cloudSource ?? source),
            ["codex", "chat", "work"],
        );
        assert("cloudLoading" in settled && !settled.cloudLoading);
        assert.equal(reads(), 2);
    } finally {
        unsubscribe();
        resolve();
    }
});

test("disabling cloud access during the initial read retires its publication", async () => {
    const { board, base, reads, disable, resolve } = deferredCatalog();
    let publications = 0;
    const unsubscribe = board.subscribe(() => publications++);
    const refresh = board.snapshot(base, true);
    const retired = assert.rejects(refresh, /工作区已变更/);
    await new Promise<void>((done) => setImmediate(done));
    disable();
    assert.equal(await board.snapshot(base, false), base);
    resolve();
    await retired;
    unsubscribe();
    assert.equal(reads(), 1);
    assert.equal(publications, 0);
});

test("the startup history head recovers while the directory is still loading", async () => {
    const { owner, base } = deferredCatalog();
    const conversations = [null, "tpp"].map((origin, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000005${index}`,
            is_archived: false,
            conversation_origin: origin,
        }),
    );
    let finishDirectory!: (value: CloudDirectory) => void;
    const directory = new Promise<CloudDirectory>((resolve) => {
        finishDirectory = resolve;
    });
    let finishHistory!: (value: CloudHistoryWindow) => void;
    const history = new Promise<CloudHistoryWindow>((resolve) => {
        finishHistory = resolve;
    });
    let now = 1000000;
    let directoryReads = 0;
    let headReads = 0;
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            if (command.action === "directory") {
                directoryReads++;
                return directory;
            }
            assert.equal(command.action, "history");
            assert.equal(command.archived, false);
            assert.equal(command.offset, 0);
            if (++headReads === 1) throw new Error("App history is temporarily unavailable");
            return history;
        },
    });
    const board = createCloudBoard(
        desktop,
        { owner: () => owner, load: async () => ({}), async save() {} },
        () => now,
    );
    const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
    try {
        await board.snapshot(base, false, true);
        await settle();
        assert.equal(headReads, 1);
        now += 1000;
        await board.snapshot(base, false, true);
        assert.equal(headReads, 1);
        now += 3000;
        await Promise.all([board.snapshot(base, false, true), board.snapshot(base, false, true)]);
        await settle();
        assert.equal(headReads, 2);
        assert.equal(directoryReads, 1);
        finishHistory({ rows: conversations, nextOffset: 40 });
        await settle();
        const current = await board.snapshot(base, false);
        assert("cloudLoading" in current && current.cloudLoading);
        assert("cloudActiveStatus" in current && current.cloudActiveStatus === "more");
        assert.deepEqual(
            current.sessions.map(({ cloudSource }) => cloudSource),
            [undefined, "chat", "work"],
        );
    } finally {
        finishHistory({ rows: [], nextOffset: null });
        finishDirectory({ conversations, projects: [], issues: [], conflicts: [] });
    }
});

test("saved cloud projects remain visible during startup and require App confirmation to open a draft", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const existing = { id: "g-p-existing", title: "Old title" };
    const removed = { id: "g-p-removed", title: "Removed project" };
    const current = { ...existing, title: "New title" };
    const requests: string[] = [];
    let resolve!: (value: CloudDirectory) => void;
    const directory = new Promise<CloudDirectory>((complete) => {
        resolve = complete;
    });
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            assert.equal(command.accountId, owner.accountId);
            if (command.action === "directory") return directory;
            if (command.action === "history") return { rows: [], nextOffset: null };
            if (command.action === "projects") {
                requests.push("projects");
                return [current];
            }
            assert.equal(command.action, "new");
            requests.push(`${command.mode}:${command.projectId ?? "default"}`);
            return null;
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => ({}),
        async save() {},
        async readProjects() {
            requests.push("prefetch");
            return [current];
        },
        catalogueCache: {
            async load() {
                return { checkedAt: 500, conversations: [], projects: [existing, removed] };
            },
            async save() {},
        },
    });
    const base = { accountScope: owner.accountScope, states: {}, sessions: [] };
    const page = "00000000-0000-4000-8000-000000000001";
    try {
        await board.snapshot(base, false);
        const pending = await board.snapshot(base, false);
        assert("cloudLoading" in pending && pending.cloudLoading);
        assert("cloudProjects" in pending);
        assert.deepEqual(pending.cloudProjects, [existing, removed]);
        await board.openDraft({ mode: "work", projectId: existing.id }, page);
        await assert.rejects(
            board.openDraft({ mode: "work", projectId: removed.id }, page),
            /云端项目已不可用/,
        );
        await board.openDraft({ mode: "chat", projectId: null }, page);
        assert.deepEqual(requests, ["projects", `work:${existing.id}`, "projects", "chat:default"]);
    } finally {
        resolve({ conversations: [], projects: [current], issues: [], conflicts: [] });
    }
    const settled = await board.snapshot(base, true);
    assert("cloudProjects" in settled);
    assert.deepEqual(settled.cloudProjects, [current]);
    await board.openDraft({ mode: "chat", projectId: current.id }, page);
    assert.equal(requests.length, 5);
    assert.equal(requests.at(-1), `chat:${current.id}`);
});

test("a cold board can open a project draft before history returns", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const early = { id: "g-p-project", title: "Project" };
    const late = { ...early, title: "Current project title" };
    let resolve!: (value: CloudDirectory) => void;
    const directory = new Promise<CloudDirectory>((complete) => {
        resolve = complete;
    });
    const commands: string[] = [];
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            if (command.action === "history") return new Promise(() => {});
            if (command.action === "directory") return directory;
            assert.equal(command.action, "new");
            assert.equal(command.projectId, early.id);
            commands.push(command.mode);
            return null;
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => ({}),
        async save() {},
        async readProjects(account) {
            assert.equal(account.accountId, owner.accountId);
            commands.push("projects");
            return [early];
        },
        catalogueCache: {
            load: async () => null,
            async save() {},
        },
    });
    const base = { accountScope: owner.accountScope, states: {}, sessions: [] };
    try {
        const published = new Promise<void>((done) => {
            const stop = board.subscribe(() => {
                stop();
                done();
            });
        });
        await board.snapshot(base, false);
        await published;
        const pending = await board.snapshot(base, false);
        assert("cloudLoading" in pending && pending.cloudLoading && "cloudProjects" in pending);
        assert.deepEqual(pending.cloudProjects, [early]);
        await board.openDraft(
            { mode: "chat", projectId: early.id },
            "00000000-0000-4000-8000-000000000001",
        );
        assert.deepEqual(commands, ["projects", "chat"]);
    } finally {
        resolve({ conversations: [], projects: [late], issues: [], conflicts: [] });
    }
    const complete = await board.snapshot(base, true);
    assert("cloudProjects" in complete);
    assert.deepEqual(complete.cloudProjects, [late]);
});

test("archive history reads older pages without waiting for the catalogue and preserves a restore", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const project = { id: "g-p-project", title: "Project" };
    const chat = cloudConversation({
        id: "00000000-0000-4000-8000-00000000016a",
        is_archived: true,
        gizmo_id: project.id,
    });
    const work = cloudConversation({
        id: "00000000-0000-4000-8000-00000000016b",
        is_archived: true,
        conversation_origin: "tpp",
        gizmo_id: project.id,
    });
    const older = cloudConversation({
        id: "00000000-0000-4000-8000-00000000016c",
        is_archived: true,
        conversation_origin: "tpp",
    });
    let finishDirectory!: (value: CloudDirectory) => void;
    const directory = new Promise<CloudDirectory>((resolve) => {
        finishDirectory = resolve;
    });
    let finishActive!: (value: CloudHistoryWindow) => void;
    const active = new Promise<CloudHistoryWindow>((resolve) => {
        finishActive = resolve;
    });
    const archivedReads: number[] = [];
    const opened: string[] = [];
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            switch (command.action) {
                case "directory":
                    return directory;
                case "history":
                    if (!command.archived) return active;
                    archivedReads.push(command.offset);
                    if (!command.offset) return { rows: [chat, work], nextOffset: 100 };
                    assert.equal(command.offset, 100);
                    if (archivedReads.length === 2) throw new Error("later page unavailable");
                    return { rows: [work, older], nextOffset: null };
                case "read":
                    assert.equal(command.id, chat.id);
                    return { ...chat, archived: false };
                case "open":
                    assert.equal(command.projectId, project.id);
                    opened.push(command.id);
                    return null;
                case "archive-transcript":
                    assert.equal(command.id, work.id);
                    return { row: work, transcript: { turns: [] } };
            }
            assert.equal(command.action, "change");
            assert.equal(command.id, work.id);
            assert.equal(command.change.kind, "archive");
            assert.equal(command.change.archived, false);
            return { status: "confirmed", row: { ...work, archived: false } };
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => ({
            [JSON.stringify(["chatgpt", owner.accountScope, work.id])]: {
                note: "Keep",
                version: 1,
                inputVersion: 0,
            },
        }),
        async save() {},
        readProjects: async () => [project],
    });
    const base = {
        accountScope: owner.accountScope,
        states: {},
        sessions: [] as BoardSession[],
        archivedSessions: [] as BoardSession[],
    };
    const activeChat = { ...chat, archived: false };
    try {
        await board.snapshot(base, false);
        assert.deepEqual(archivedReads, []);
        await board.archivedPage("other scope");
        assert.deepEqual(archivedReads, []);
        await Promise.all([
            board.archivedPage(owner.accountScope),
            board.archivedPage(owner.accountScope),
        ]);
        const early = await board.snapshot(base, false, true);
        assert("cloudLoading" in early && early.cloudLoading);
        assert("cloudArchiveStatus" in early);
        assert.equal(early.cloudArchiveStatus, "more");
        assert.deepEqual(
            early.archivedSessions.map(({ threadId }) => threadId),
            [chat.id, work.id],
        );
        const [, archivedWork] = early.archivedSessions;
        assert(archivedWork?.canOpen && archivedWork.canRestore);
        await assert.rejects(board.open(archivedWork.id, "board"), /恢复后可继续对话/);
        assert.deepEqual(await board.archiveTranscript(archivedWork.id), { turns: [] });
        assert.equal(archivedWork.note, "Keep");
        assert.deepEqual(archivedReads, [0]);
        finishActive({ rows: [activeChat], nextOffset: null });
        await new Promise<void>((resolve) => setImmediate(resolve));
        const merged = await board.snapshot(base, false);
        assert.deepEqual(
            merged.sessions.map(({ threadId }) => threadId),
            [chat.id],
        );
        assert.deepEqual(
            merged.archivedSessions.map(({ threadId }) => threadId),
            [work.id],
        );
        const [activeChatCard] = merged.sessions;
        assert(activeChatCard?.canOpen);
        await board.open(activeChatCard.id, "board");
        assert.deepEqual(opened, [chat.id]);
        const result = await board.changeConversation(
            archivedWork,
            { kind: "archive", archived: false, updatedAt: 0 },
            "board",
        );
        assert.equal(result.status, "confirmed");
        await assert.rejects(
            async () => board.archivedPage(owner.accountScope, true),
            /later page unavailable/,
        );
        await Promise.all([
            board.archivedPage(owner.accountScope, true),
            board.archivedPage(owner.accountScope, true),
        ]);
        const olderPage = await board.snapshot(base, false);
        assert("cloudArchiveStatus" in olderPage);
        assert.equal(olderPage.cloudArchiveStatus, "loading");
        assert.deepEqual(
            olderPage.archivedSessions.map(({ threadId }) => threadId),
            [older.id],
        );
        await board.archivedPage(owner.accountScope, true);
        assert.deepEqual(archivedReads, [0, 100, 100]);
    } finally {
        finishDirectory({
            conversations: [activeChat, work, older],
            projects: [project],
            issues: [],
            conflicts: [],
        });
    }
    const settled = await board.snapshot(base, true);
    assert("cloudArchiveStatus" in settled);
    assert.equal(settled.cloudArchiveStatus, "complete");
    assert.deepEqual(
        settled.archivedSessions.map(({ threadId }) => threadId),
        [older.id],
    );
    assert.deepEqual(
        settled.sessions.map(({ threadId }) => threadId),
        [chat.id, work.id],
    );
});

test("an archive result locates its conversation before the catalogue finishes", async () => {
    const { owner, base: native } = deferredCatalog();
    const base = { ...native, archivedSessions: [] as BoardSession[] };
    let finishDirectory!: (result: CloudDirectory) => void;
    const directory = new Promise<CloudDirectory>((resolve) => {
        finishDirectory = resolve;
    });
    const known = [null, "tpp"].map((origin, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000000${index + 1}`,
            conversation_origin: origin,
            is_archived: true,
        }),
    );
    const ids = known.map(({ id }) => JSON.stringify(["chatgpt", owner.accountScope, id]));
    const [chatId, workId] = ids;
    assert(chatId && workId);
    const reads: ThreadId[] = [];
    let restored = false;
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            if (command.action === "directory") return directory;
            if (command.action === "history") {
                assert.equal(command.archived, false);
                return { rows: [], nextOffset: null };
            }
            assert.equal(command.action, "read");
            const row = known.find(({ id }) => id === command.id);
            assert(row);
            reads.push(row.id);
            return { ...row, archived: !restored };
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => ({
            [workId]: { note: "Keep Work note", version: 1, inputVersion: 0 },
        }),
        async save() {
            assert.fail("locating an archive result changed the board record");
        },
    });
    try {
        await board.snapshot(base, false);
        await assert.rejects(board.archivedEntry("wrong scope", chatId));
        await assert.rejects(board.archivedEntry(owner.accountScope, "wrong id"));
        assert.deepEqual(reads, []);
        for (const id of ids)
            assert.equal(await board.archivedEntry(owner.accountScope, id), "archived");
        const early = await board.snapshot(base, false);
        assert.deepEqual(
            early.archivedSessions.map(({ cloudSource, note }) => [cloudSource, note]),
            [
                ["chat", ""],
                ["work", "Keep Work note"],
            ],
        );
        restored = true;
        assert.equal(await board.archivedEntry(owner.accountScope, workId), "active");
    } finally {
        finishDirectory({ conversations: known, projects: [], issues: [], conflicts: [] });
    }
    const settled = await board.snapshot(base, true);
    assert.deepEqual(reads, [known[0]?.id, known[1]?.id, known[1]?.id]);
    assert.deepEqual(
        settled.archivedSessions.map(({ id }) => id),
        [chatId],
    );
    assert.equal(settled.sessions.find(({ id }) => id === workId)?.note, "Keep Work note");
});

test("an older active page joins the visible directory without replacing a fresher card", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const [chat, work] = [null, "tpp"].map((conversation_origin, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000018${index}`,
            title: index ? "Older Work" : "Current Chat",
            is_archived: false,
            conversation_origin,
        }),
    );
    assert(chat && work);
    let finishDirectory!: (value: CloudDirectory) => void;
    const directory = new Promise<CloudDirectory>((resolve) => {
        finishDirectory = resolve;
    });
    const offsets: number[] = [];
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            if (command.action === "directory") return directory;
            assert.equal(command.action, "history");
            assert.equal(command.archived, false);
            offsets.push(command.offset);
            return command.offset === 0
                ? { rows: [chat], nextOffset: 40 }
                : { rows: [{ ...chat, title: "Stale Chat" }, work], nextOffset: null };
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => ({}),
        async save() {},
    });
    const base = { accountScope: owner.accountScope, states: {}, sessions: [] as BoardSession[] };
    try {
        await board.snapshot(base, false);
        await new Promise<void>((resolve) => setImmediate(resolve));
        const first = await board.snapshot(base, false);
        assert("cloudActiveStatus" in first && first.cloudActiveStatus === "more");
        assert.deepEqual(
            first.sessions.map(({ title }) => title),
            [chat.title],
        );
        await board.nextActivePage("other-workspace");
        await Promise.all([
            board.nextActivePage(owner.accountScope),
            board.nextActivePage(owner.accountScope),
        ]);
        const loaded = await board.snapshot(base, false);
        assert.deepEqual(
            loaded.sessions.map(({ title }) => title),
            [chat.title, work.title],
        );
        assert("cloudActiveStatus" in loaded && loaded.cloudActiveStatus === "loading");
        await board.nextActivePage(owner.accountScope);
        assert.deepEqual(offsets, [0, 40]);
    } finally {
        finishDirectory({ conversations: [chat, work], projects: [], issues: [], conflicts: [] });
    }
    const full = await board.snapshot(base, true);
    assert("cloudActiveStatus" in full && full.cloudActiveStatus === "complete");
});

test("peer confirmations move a card immediately and protect it from older reads", async () => {
    const accountScope = "a".repeat(64);
    const owner = { accountId: "workspace", userId: "user", accountScope };
    const base = {
        accountScope,
        states: { review: "Review" },
        sessions: [] as BoardSession[],
        archivedSessions: [] as BoardSession[],
    };
    const before = cloudConversation({
        id: "00000000-0000-4000-8000-000000000081",
        title: "Before",
        is_archived: false,
        conversation_origin: "tpp",
    });
    const archived = { ...before, title: "Confirmed", archived: true };
    const restored = { ...archived, archived: false };
    let finishDirectory!: (directory: CloudDirectory) => void;
    const directory = new Promise<CloudDirectory>((resolve) => (finishDirectory = resolve));
    let finishLate!: (event: CloudConfirmation) => void;
    const late = new Promise<CloudConfirmation>((resolve) => (finishLate = resolve));
    let enabled = true;
    const calls: string[] = [];
    const key = JSON.stringify(["chatgpt", accountScope, before.id]);
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            calls.push(command.action);
            if (command.action === "history") return { rows: [before], nextOffset: null };
            if (command.action === "directory") return directory;
            assert.fail("peer confirmations must not call App history or request a point read");
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => (enabled ? owner : undefined),
        load: async () => ({
            [key]: { note: "Keep", legacyPlacement: "review", version: 1, inputVersion: 0 },
        }),
        async save() {},
        async readConfirmation(scope, revision) {
            assert.equal(scope, accountScope);
            if (revision === 2 || revision === 5) return { ...(await late), revision };
            return { revision, row: revision === 1 ? archived : restored };
        },
    });
    const full = board.snapshot(base, true);
    await board.receiveConfirmation(1);
    const archivedCard = (await board.snapshot(base, false)).archivedSessions[0];
    assert.equal(archivedCard?.title, "Confirmed");
    assert.equal(archivedCard?.note, "Keep");
    const older = board.receiveConfirmation(2);
    await board.receiveConfirmation(3);
    finishLate({ revision: 2, row: archived });
    await older;
    finishDirectory({ conversations: [before], projects: [], issues: [], conflicts: [] });
    const activeCard = (await full).sessions[0];
    assert.equal(activeCard?.title, "Confirmed");
    assert.equal(activeCard?.state, "review");
    assert.deepEqual(calls, ["history", "directory", "directory"]);
    const disable = board.receiveConfirmation(5);
    enabled = false;
    await disable;
    assert.deepEqual(await board.snapshot(base, false), base);
});

for (const source of ["catalogue", "status polling"] as const) {
    test(`${source} rate limits pause the other App read path and coalesce retry after cooldown`, async () => {
        const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
        const row = cloudConversation({
            id: "00000000-0000-4000-8000-00000000011a",
            is_archived: false,
        });
        let clock = 1000000;
        let limited = true;
        let directoryReads = 0;
        let historyReads = 0;
        let detailReads = 0;
        const desktop = createDesktopConnection({
            bootstrap: () => null,
            async send() {},
            async sidebar(command) {
                assert.equal(command.kind, "cloud");
                switch (command.action) {
                    case "directory":
                        directoryReads++;
                        return {
                            conversations: [row],
                            issues: [],
                            conflicts: [],
                            projects: [],
                            ...(limited && source === "catalogue" && { rateLimited: true }),
                        };
                    case "history":
                        historyReads++;
                        if (limited && source === "status polling" && historyReads > 1)
                            throw new Error("429 Too many requests");
                        return { rows: [row], nextOffset: null };
                    case "read":
                        detailReads++;
                        assert.equal(command.id, row.id);
                        return row;
                    default:
                        assert.fail("unexpected App command");
                }
            },
        });
        const board = createCloudBoard(
            desktop,
            {
                owner: () => owner,
                load: async () => ({}),
                async save() {},
            },
            () => clock,
        );
        const base = {
            accountScope: owner.accountScope,
            states: {},
            sessions: [] as BoardSession[],
        };
        await board.snapshot(base, true, true);
        await new Promise<void>((resolve) => setImmediate(resolve));
        const reads = source === "catalogue" ? [1, 1, 0] : [2, 2, 0];
        assert.deepEqual([directoryReads, historyReads, detailReads], reads);
        const generation = board.generation();
        assert(generation && board.followSubmission(generation, row.id));
        clock += 59999;
        const paused = await board.snapshot(base, true, true);
        assert.equal(paused.sessions[0]?.threadId, row.id);
        assert("cloudIssues" in paused);
        assert.match(JSON.stringify(paused.cloudIssues), /限流/);
        assert.deepEqual([directoryReads, historyReads, detailReads], reads);

        limited = false;
        clock++;
        await board.snapshot(base, false, true);
        const joined = await board.snapshot(base, true, true);
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(directoryReads, Number(reads[0]) + 2);
        assert.equal(detailReads, 1);
        assert("cloudIssues" in joined);
        assert.deepEqual(joined.cloudIssues, []);
    });
}

for (const delay of [60000, 120001]) {
    test(`a rate-limited second pass retries with the first pass only while fresh (${delay} ms)`, async () => {
        const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
        const chat = cloudConversation({
            id: "00000000-0000-4000-8000-00000000012a",
            title: "Original",
            is_archived: false,
        });
        const archive = cloudConversation({
            id: "00000000-0000-4000-8000-00000000012b",
            conversation_origin: "tpp",
            is_archived: true,
        });
        let clock = 1000000;
        let directoryReads = 0;
        const changed = { ...chat, title: "Saved during the pause" };
        const scanStarts: number[] = [];
        const desktop = createDesktopConnection({
            bootstrap: () => null,
            async send() {},
            async sidebar(command) {
                assert.equal(command.kind, "cloud");
                switch (command.action) {
                    case "history":
                        return { rows: [chat], nextOffset: null };
                    case "directory": {
                        directoryReads++;
                        const directory: CloudDirectory = {
                            conversations: [chat, archive],
                            issues: [],
                            conflicts: [],
                            projects: [],
                        };
                        if (directoryReads === 2)
                            return { ...directory, conversations: [], rateLimited: true };
                        if (delay > 120000 && directoryReads > 2)
                            directory.conversations[0] = changed;
                        return directory;
                    }
                    case "change":
                        assert.equal(command.id, chat.id);
                        return { status: "confirmed", row: changed };
                    default:
                        assert.fail("unexpected App command");
                }
            },
        });
        const board = createCloudBoard(
            desktop,
            {
                owner: () => owner,
                load: async () => ({}),
                async save() {},
                catalogueCache: {
                    load: async () => null,
                    async save(_scope, snapshot) {
                        scanStarts.push(snapshot.checkedAt);
                    },
                },
            },
            () => clock,
        );
        const base = {
            accountScope: owner.accountScope,
            states: {},
            sessions: [] as BoardSession[],
            archivedSessions: [] as BoardSession[],
        };
        const paused = await board.snapshot(base, true);
        const [card] = paused.sessions;
        assert(card);
        assert.equal(directoryReads, 2);
        const receipt = await board.changeConversation(
            card,
            { kind: "rename", previousTitle: chat.title, title: changed.title },
            "board",
        );
        assert.equal(receipt.status, "confirmed");

        clock += delay;
        const settled = await board.snapshot(base, true);
        assert.equal(directoryReads, delay > 120000 ? 4 : 3);
        assert.deepEqual(scanStarts, [delay > 120000 ? clock : 1000000]);
        assert.equal(settled.sessions[0]?.title, changed.title);
        assert.equal(settled.archivedSessions[0]?.threadId, archive.id);
        assert("cloudIssues" in settled);
        assert.deepEqual(settled.cloudIssues, []);
    });
}

test("direct editing and opening saved cloud cards use an exact App read during directory loading", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const chat = cloudConversation({
        id: "00000000-0000-4000-8000-00000000012a",
        is_archived: true,
        gizmo_id: "g-p-old",
    });
    const work = cloudConversation({
        id: "00000000-0000-4000-8000-00000000012b",
        is_archived: false,
        conversation_origin: "tpp",
    });
    let finishDirectory!: (value: CloudDirectory) => void;
    const directory = new Promise<CloudDirectory>((resolve) => {
        finishDirectory = resolve;
    });
    const requests: string[] = [];
    let workReadable = false;
    let stored: Record<string, CardRecord> = {};
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            if (command.kind === "context") return { ...owner, sections: [] };
            assert.equal(command.kind, "cloud");
            switch (command.action) {
                case "history":
                    return { rows: [], nextOffset: null };
                case "directory":
                    return directory;
                case "read":
                    requests.push(`read:${command.id}`);
                    if (!workReadable) throw new Error("App 无法访问此会话");
                    return work;
                case "archive-transcript":
                    requests.push(`archive-transcript:${command.id}`);
                    assert.equal(command.id, chat.id);
                    return {
                        row: { ...chat, projectId: "g-p-current" },
                        transcript: { turns: [] },
                    };
                case "change": {
                    const { change } = command;
                    assert(change.kind !== "project");
                    requests.push(`change:${command.id}:${change.kind}`);
                    const row =
                        change.kind === "rename"
                            ? { ...work, title: change.title }
                            : { ...chat, projectId: "g-p-current", archived: change.archived };
                    return { status: "confirmed", row };
                }
                case "open":
                    requests.push(`open:${command.id}:${command.projectId}`);
                    return null;
                default:
                    assert.fail("unexpected App command");
            }
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => stored,
        async save({ id, record }) {
            stored = { ...stored, [id]: record };
        },
        catalogueCache: {
            async load() {
                return {
                    checkedAt: 500,
                    conversations: [chat, work],
                    projects: [{ id: "g-p-current", title: "Current project" }],
                };
            },
            async save() {},
        },
    });
    const base = {
        accountScope: owner.accountScope,
        states: {},
        sessions: [] as BoardSession[],
        archivedSessions: [] as BoardSession[],
    };
    try {
        await board.snapshot(base, false, true);
        const loading = await board.snapshot(base, false, true);
        assert("cloudLoading" in loading && loading.cloudLoading);
        const [savedWork] = loading.sessions;
        const [savedChat] = loading.archivedSessions;
        assert(
            savedWork?.canOpen &&
                savedWork.canVerifyCloudEdit &&
                !savedWork.readOnly &&
                !savedWork.canArchive,
        );
        assert(savedChat?.canOpen && savedChat.readOnly && savedChat.canRestore);
        await assert.rejects(board.verifyEdit(savedWork.id), /App 无法访问此会话/);
        const waiting = await board.snapshot(base, false, true);
        assert.equal(waiting.sessions[0]?.canRename, false);
        await board.archiveTranscript(savedChat.id);
        workReadable = true;
        await board.verifyEdit(savedWork.id);
        const confirmed = await board.snapshot(base, false, true);
        const [liveWork] = confirmed.sessions;
        const [liveChat] = confirmed.archivedSessions;
        assert(
            liveWork?.canOpen && liveWork.canRename && liveWork.canArchive && !liveWork.readOnly,
        );
        assert(liveChat?.canOpen && liveChat.canRestore);
        assert.equal(liveChat.cloudProject, "Current project");
        await board.edit(base, {
            ...sessionRevision(liveWork),
            intent: "save-note",
            note: "Work note",
        });
        assert.equal((await board.snapshot(base, false)).sessions[0]?.note, "Work note");
        await board.changeConversation(
            liveWork,
            { kind: "rename", previousTitle: work.title, title: "Current Work" },
            "board",
        );
        await board.changeConversation(
            liveChat,
            { kind: "archive", archived: false, updatedAt: liveChat.updatedAt },
            "board",
        );
        assert.deepEqual(requests.slice(0, 6), [
            `read:${work.id}`,
            `archive-transcript:${chat.id}`,
            `read:${work.id}`,
            `read:${work.id}`,
            `change:${work.id}:rename`,
            `change:${chat.id}:archive`,
        ]);
    } finally {
        finishDirectory({ conversations: [chat, work], projects: [], issues: [], conflicts: [] });
    }
    const merged = await board.snapshot(base, true);
    assert.equal(
        merged.sessions.find(({ threadId }) => threadId === work.id)?.title,
        "Current Work",
    );
    assert.equal(merged.sessions.find(({ threadId }) => threadId === work.id)?.note, "Work note");
    assert.equal(
        merged.sessions.find(({ threadId }) => threadId === chat.id)?.projectId,
        '["chatgpt","g-p-current"]',
    );
    assert.deepEqual(merged.archivedSessions, []);
});

test("a newer cross-window archive prevents editing after a delayed cache lookup", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const chat = cloudConversation({
        id: "00000000-0000-4000-8000-00000000012c",
        title: "Original Chat",
        is_archived: false,
    });
    const archived = { ...chat, archived: true, title: "Confirmed Chat" };
    let finishRead!: (value: typeof chat) => void;
    let startRead!: () => void;
    const started = new Promise<void>((resolve) => {
        startRead = resolve;
    });
    const read = new Promise<typeof chat>((resolve) => {
        finishRead = resolve;
    });
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            if (command.action === "history") return { rows: [], nextOffset: null };
            if (command.action === "directory") return new Promise(() => {});
            if (command.action === "read") {
                startRead();
                return read;
            }
            assert.fail("editing should not navigate to the conversation");
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => ({}),
        async save() {
            assert.fail("an archived card cannot save placement or priority");
        },
        async readConfirmation() {
            return { revision: 1, row: archived };
        },
        catalogueCache: {
            async load() {
                return { checkedAt: 500, conversations: [chat], projects: [] };
            },
            async save() {},
        },
    });
    const base = {
        accountScope: owner.accountScope,
        states: { review: "Review" },
        sessions: [] as BoardSession[],
        archivedSessions: [] as BoardSession[],
    };
    await board.snapshot(base, false);
    const [cached] = (await board.snapshot(base, false, true)).sessions;
    assert(cached && !cached.readOnly && cached.priorityRevision);
    const editing = [
        board.verifyEdit(cached.id),
        board.edit(base, { ...sessionRevision(cached), intent: "defer" }),
        board.priority(cached.id, {
            ...cached.priorityRevision,
            kind: "cloud",
            value: "high",
            accountScope: owner.accountScope,
        }),
    ].map((operation) => assert.rejects(operation, /无法编辑此云端会话/));
    await started;
    await board.receiveConfirmation(1);
    finishRead(chat);
    await Promise.all(editing);
    const current = await board.snapshot(base, false, true);
    assert.deepEqual(current.sessions, []);
    assert.equal(current.archivedSessions[0]?.title, archived.title);
    assert.equal(current.archivedSessions[0]?.canRestore, true);
});

const cachedArchiveCases = [
    { source: "chat", archive: false },
    { source: "work", archive: false },
    { source: "chat", archive: true },
    { source: "work", archive: true },
] as const;

for (const { source, archive } of cachedArchiveCases) {
    test(`cached ${source} can ${archive ? "archive" : "restore"} while history is still loading`, async () => {
        const view = archive
            ? ({
                  from: "sessions",
                  to: "archivedSessions",
                  flag: "canArchive",
                  error: /无法归档/,
              } as const)
            : ({
                  from: "archivedSessions",
                  to: "sessions",
                  flag: "canRestore",
                  error: /无法恢复/,
              } as const);
        const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
        const before = cloudConversation({
            id: "00000000-0000-4000-8000-00000000014a",
            is_archived: !archive,
            conversation_origin: source === "work" ? "tpp" : null,
            update_time: 200,
        });
        const unknown = cloudConversation({
            id: "00000000-0000-4000-8000-00000000014b",
            is_archived: !archive,
            conversation_origin: "unknown",
            update_time: 200,
        });
        const after = { ...before, archived: archive };
        const change = {
            kind: "archive",
            archived: archive,
            updatedAt: archive ? 200 : 0,
        } as const;
        let finishDirectory!: (value: CloudDirectory) => void;
        const directory = new Promise<CloudDirectory>((resolve) => {
            finishDirectory = resolve;
        });
        const firstPage = new Promise<CloudHistoryWindow>(() => {});
        const commands: string[] = [];
        const desktop = createDesktopConnection({
            bootstrap: () => null,
            async send() {},
            async sidebar(command) {
                assert.equal(command.kind, "cloud");
                switch (command.action) {
                    case "history":
                        return firstPage;
                    case "directory":
                        return directory;
                    case "change":
                        assert.equal(command.id, before.id);
                        assert.deepEqual(command.change, change);
                        commands.push("change");
                        return source === "chat"
                            ? { status: "confirmed", row: after }
                            : { status: "pending" };
                    case "read":
                        assert.equal(command.id, before.id);
                        commands.push("read");
                        return after;
                    default:
                        assert.fail("changing archive state does not open a conversation");
                }
            },
        });
        const key = JSON.stringify(["chatgpt", owner.accountScope, before.id]);
        const board = createCloudBoard(desktop, {
            owner: () => owner,
            load: async () => ({
                [key]: { note: "Keep", legacyPlacement: "review", version: 1, inputVersion: 0 },
            }),
            async save() {
                assert.fail("changing archive state does not rewrite the board record");
            },
            catalogueCache: {
                async load() {
                    return { checkedAt: 100, conversations: [before, unknown], projects: [] };
                },
                async save() {},
            },
        });
        const base = {
            accountScope: owner.accountScope,
            states: { review: "Review" },
            sessions: [] as BoardSession[],
            archivedSessions: [] as BoardSession[],
        };
        async function refused(card: BoardSession, requested: CloudChange = change) {
            const receipt = await board.changeConversation(card, requested, "board");
            assert.equal(receipt.status, "rejected");
            assert.match(receipt.message, view.error);
        }
        try {
            await board.snapshot(base, false);
            const waiting = await board.snapshot(base, false, true);
            const [saved, unsupported] = waiting[view.from];
            assert(saved?.[view.flag]);
            assert.equal(saved.readOnly, !archive);
            assert(unsupported?.readOnly && !unsupported[view.flag]);
            await refused(unsupported);
            if (archive) await refused(saved, { ...change, updatedAt: 100 });
            const receipt = await board.changeConversation(saved, change, "board");
            assert.equal(receipt.status, source === "chat" ? "confirmed" : "pending");
            await board.snapshot(base, false, true);
            await new Promise<void>((resolve) => setImmediate(resolve));
            const changed = await board.snapshot(base, false);
            const [moved] = changed[view.to];
            assert.equal(moved?.id, saved.id);
            assert.equal(moved?.note, "Keep");
            assert.equal(moved?.state, "review");
            assert.deepEqual(commands, source === "chat" ? ["change"] : ["change", "read"]);
        } finally {
            finishDirectory({
                conversations: [before, unknown],
                projects: [],
                issues: [],
                conflicts: [],
            });
        }
        const merged = await board.snapshot(base, true);
        assert.deepEqual(
            merged[view.to].map(({ threadId }) => threadId),
            [before.id],
        );
        assert.deepEqual(
            merged[view.from].map(({ threadId }) => threadId),
            [unknown.id],
        );
    });
}

test("rate-limited Chat and Work keep cached notes, placement and cloud changes locked", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const oldChat = cloudConversation({
        id: "00000000-0000-4000-8000-00000000013a",
        is_archived: true,
        gizmo_id: "g-p-saved",
        title: "Saved Chat",
    });
    const oldWork = cloudConversation({
        id: "00000000-0000-4000-8000-00000000013b",
        is_archived: false,
        title: "Saved Work",
        conversation_origin: "tpp",
    });
    const activeChat = cloudConversation({
        id: "00000000-0000-4000-8000-00000000013c",
        is_archived: false,
        title: "Active Chat",
    });
    let currentOwner = owner;
    const appOwner = owner;
    let clock = 1000000;
    let limited = false;
    let rows = [oldChat, oldWork, activeChat];
    const cache = new Map<string, CloudCatalogueSnapshot>();
    const opens: { id: string; projectId: string | null }[] = [];
    const prior: CardRecord = {
        note: "Previous",
        version: 4,
        inputVersion: 2,
        phaseKey: "confirmed-phase",
        legacyPlacement: "review",
        manual: true,
        priority: "high",
    };
    const records: Record<string, CardRecord> = Object.fromEntries(
        [oldWork, activeChat].map(({ id }) => [
            JSON.stringify(["chatgpt", owner.accountScope, id]),
            prior,
        ]),
    );
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            if (command.kind === "context") return appOwner;
            assert.equal(command.kind, "cloud");
            assert.equal(command.accountId, owner.accountId);
            assert.equal(command.userId, owner.userId);
            if (command.action === "history") {
                if (limited) throw new Error("429 Too many requests");
                return { rows: rows.filter(({ archived }) => !archived), nextOffset: null };
            }
            if (command.action === "read") {
                assert.equal(limited, false);
                const row = rows.find(({ id }) => id === command.id);
                assert(row);
                return row;
            }
            if (command.action === "open") {
                assert.equal(command.boardRoute, "board");
                opens.push({ id: command.id, projectId: command.projectId });
                return null;
            }
            assert.equal(command.action, "directory");
            const catalogue = { projects: [], issues: [], conflicts: [] };
            return limited
                ? { ...catalogue, conversations: [], rateLimited: true }
                : { ...catalogue, conversations: rows };
        },
    });
    const ports = {
        owner: () => currentOwner,
        load: async () => records,
        async save({ id, expected, record }: { id: string; expected: number; record: CardRecord }) {
            assert.equal(expected, records[id]?.version);
            records[id] = record;
        },
        catalogueCache: {
            async load(scope: string) {
                return cache.get(scope) ?? null;
            },
            async save(scope: string, snapshot: CloudCatalogueSnapshot) {
                cache.set(scope, snapshot);
            },
        },
    };
    const base = {
        accountScope: owner.accountScope,
        states: { review: "Review" },
        sessions: [] as BoardSession[],
        archivedSessions: [] as BoardSession[],
    };
    await createCloudBoard(desktop, ports, () => clock).snapshot(base, true, true);
    assert.deepEqual(cache.get(owner.accountScope)?.conversations, rows);
    limited = true;

    const reopened = createCloudBoard(desktop, ports, () => clock);
    const paused = await reopened.snapshot(base, true, true);
    const [work, active] = paused.sessions;
    const [chat] = paused.archivedSessions;
    assert(chat && work && active);
    assert.equal(chat.title, oldChat.title);
    assert.equal(work.title, oldWork.title);
    assert(chat.readOnly && chat.canOpen && chat.canRestore === false && chat.canRename === false);
    assert(work.readOnly && work.canOpen && work.canArchive === false && work.canRename === false);
    assert.equal(work.canVerifyCloudEdit, undefined);
    assert.equal(chat.presence, "cachedUnknown");
    assert.equal(work.priorityRevision, undefined);
    await assert.rejects(reopened.archiveTranscript(chat.id), /限流/);
    await assert.rejects(reopened.open(chat.id, "board"), /恢复后可继续对话/);
    await assert.rejects(reopened.open(work.id, "board"), /限流/);
    assert.deepEqual(opens, []);
    const refused = await reopened.changeConversation(
        chat,
        { kind: "archive", archived: false, updatedAt: chat.updatedAt },
        "board",
    );
    assert.equal(refused.status, "rejected");
    assert.match(refused.message, /当前无法恢复此云端会话/);
    for (const card of [work, active]) {
        await assert.rejects(reopened.verifyEdit(card.id), /无法编辑此云端会话/);
        await assert.rejects(
            reopened.edit(
                base,
                { ...sessionRevision(card), intent: "save-note", note: "Updated" },
                true,
            ),
            /无法编辑此云端会话/,
        );
        assert.deepEqual(records[card.id], prior);
    }
    assert.deepEqual(cache.get(owner.accountScope)?.conversations, rows);

    rows = [{ ...oldWork, title: "Current title" }];
    clock += 60000;
    limited = false;
    const current = await reopened.snapshot(base, true, true);
    const [live] = current.sessions;
    assert(live?.canOpen && live.canRename);
    assert.equal(live.title, "Current title");
    assert.deepEqual(current.archivedSessions, []);
    await reopened.open(live.id, "board");
    assert.deepEqual(opens, [{ id: oldWork.id, projectId: null }]);
    await assert.rejects(reopened.open(chat.id, "board"), /没有此云端会话/);
    assert.deepEqual(cache.get(owner.accountScope)?.conversations, rows);
    currentOwner = { ...owner, accountId: "another workspace", accountScope: "b".repeat(64) };
    await assert.rejects(reopened.open(work.id, "board"), /没有此云端会话/);
});

for (const origin of [null, "tpp"] as const) {
    test(`${origin === null ? "Chat" : "Work"} rejects an active card archived after the catalogue read`, async () => {
        const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
        const listed = cloudConversation({
            id: "00000000-0000-4000-8000-000000000132",
            conversation_origin: origin,
            is_archived: false,
            gizmo_id: "g-p-old",
        });
        const archived = { ...listed, archived: true };
        const restored = { ...listed, projectId: "g-p-current" };
        let current = archived;
        const opens: (string | null)[] = [];
        const desktop = createDesktopConnection({
            bootstrap: () => null,
            async send() {},
            async sidebar(command) {
                assert.equal(command.kind, "cloud");
                switch (command.action) {
                    case "history":
                        return { rows: [listed], nextOffset: null };
                    case "directory":
                        return { conversations: [listed], projects: [], issues: [], conflicts: [] };
                    case "read":
                        assert.equal(command.id, listed.id);
                        return current;
                    case "archive-transcript":
                        return { row: current, transcript: { turns: [] } };
                    case "change":
                        assert.equal(command.change.kind, "archive");
                        assert.equal(command.change.archived, false);
                        current = restored;
                        return { status: "confirmed", row: current };
                    case "open":
                        opens.push(command.projectId);
                        return null;
                    default:
                        assert.fail("unexpected App command");
                }
            },
        });
        const board = createCloudBoard(desktop, {
            owner: () => owner,
            load: async () => ({}),
            async save() {},
        });
        const base = {
            accountScope: owner.accountScope,
            states: {},
            sessions: [] as BoardSession[],
            archivedSessions: [] as BoardSession[],
        };
        const [stale] = (await board.snapshot(base, true)).sessions;
        assert(stale?.canOpen);
        await assert.rejects(board.open(stale.id, "board"), /恢复后可继续对话/);
        assert.deepEqual(opens, []);
        const after = await board.snapshot(base, false);
        assert.deepEqual(after.sessions, []);
        assert.equal(after.archivedSessions[0]?.id, stale.id);
        assert.deepEqual(await board.archiveTranscript(stale.id), { turns: [] });
        const restore = await board.changeConversation(
            stale,
            { kind: "archive", archived: false, updatedAt: 0 },
            "board",
        );
        assert.equal(restore.status, "confirmed");
        await board.open(stale.id, "board");
        assert.deepEqual(opens, [restored.projectId]);
    });
}

test("live cloud cards open after an exact read without waiting for the project catalogue", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const work = cloudConversation({
        id: "00000000-0000-4000-8000-00000000013e",
        conversation_origin: "tpp",
        is_archived: false,
    });
    const chat = cloudConversation({
        id: "00000000-0000-4000-8000-00000000013f",
        gizmo_id: "g-p-known",
        is_archived: false,
    });
    const history = (archived: boolean) => {
        const page = cloudHistoryWindow(
            {
                items: [
                    {
                        id: `00000000-0000-4000-8000-00000000013${archived ? "d" : "c"}`,
                        gizmo_id: null,
                        is_archived: archived,
                        conversation_origin: archived ? "tpp" : null,
                    },
                ],
                offset: 0,
                limit: 40,
                total: 1,
            },
            archived,
            0,
        );
        if (archived) {
            page.rows.push(
                cloudConversation({
                    id: "00000000-0000-4000-8000-000000000137",
                    gizmo_id: "g-p-work",
                    conversation_origin: "tpp",
                    is_archived: true,
                }),
            );
        }
        return page;
    };
    let finishDirectory!: (value: CloudDirectory) => void;
    const directory = new Promise<CloudDirectory>((resolve) => {
        finishDirectory = resolve;
    });
    const details: string[] = [];
    const opens: (string | null)[] = [];
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            if (command.action === "directory") return directory;
            if (command.action === "history") {
                const page = history(command.archived);
                if (!command.archived) page.rows.push(work, chat);
                return page;
            }
            if (command.action === "read") {
                details.push(command.id);
                if (command.id === work.id) throw new Error("429 Too many requests");
                if (command.id === chat.id) return chat;
                const [projectless] = history(false).rows;
                assert(projectless?.id === command.id);
                return projectless;
            }
            assert.equal(command.action, "open");
            opens.push(command.projectId);
            return null;
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => ({}),
        async save() {},
    });
    const base = {
        accountScope: owner.accountScope,
        states: {},
        sessions: [] as BoardSession[],
        archivedSessions: [] as BoardSession[],
    };
    const scanning = board.snapshot(base, true);
    try {
        await new Promise<void>((resolve) => setImmediate(resolve));
        await board.archivedPage(owner.accountScope);
        const { sessions, archivedSessions } = await board.snapshot(base, false);
        const [projectlessChat, workCard, chatCard] = sessions;
        const [projectlessWork, projectWork] = archivedSessions;
        assert(projectlessChat?.canOpen && projectlessWork?.canOpen && projectWork?.canOpen);
        assert(workCard?.canOpen && chatCard?.canOpen);
        await board.open(projectlessChat.id, "board");
        await assert.rejects(board.open(projectlessWork.id, "board"), /恢复后可继续对话/);
        await board.open(chatCard.id, "board");
        await assert.rejects(board.open(projectWork.id, "board"), /恢复后可继续对话/);
        assert.deepEqual(details, [projectlessChat.threadId, chat.id]);
        await assert.rejects(board.open(workCard.id, "board"), /限流/);
        assert.deepEqual(details, [projectlessChat.threadId, chat.id, work.id]);
        assert.deepEqual(opens, [null, chat.projectId]);
    } finally {
        finishDirectory({ conversations: [], projects: [], issues: [], conflicts: [] });
        await scanning;
    }
});

test("a cloud card open can time out during App navigation and retry independently", async (context) => {
    context.mock.timers.enable({ apis: ["setTimeout"] });
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000131",
        is_archived: false,
    });
    const previous = new AbortController();
    const attempts: (string | undefined)[] = [];
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            if (command.action === "history") return { rows: [row], nextOffset: null };
            if (command.action === "directory")
                return { conversations: [row], issues: [], projects: [], conflicts: [] };
            if (command.action === "read") return row;
            assert.equal(command.action, "open");
            attempts.push(command.openAttempt);
            return attempts.length === 1 ? new Promise(() => {}) : null;
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => ({}),
        async save() {},
    });
    const base = { accountScope: owner.accountScope, states: {}, sessions: [] as BoardSession[] };
    const [card] = (await board.snapshot(base, true)).sessions;
    assert(card?.canOpen);
    const pending = board.open(card.id, "board", { id: "first", signal: previous.signal });
    const timedOut = assert.rejects(pending, /打开云端会话超时/);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(attempts, ["first"]);
    context.mock.timers.tick(nativeRequestTimeoutMs);
    await timedOut;
    previous.abort();
    const next = new AbortController();
    const reopened = await board.open(card.id, "board", { id: "second", signal: next.signal });
    assert.equal(reopened.threadId, row.id);
    assert.deepEqual(attempts, ["first", "second"]);
});

test("known cloud reply times sort a reopened column even when a fresh directory has only summaries", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const rows = [null, "tpp"].map((origin, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000014${index}`,
            conversation_origin: origin,
            is_archived: false,
            create_time: 10 + index,
        }),
    );
    const metadata = { projects: [], issues: [], conflicts: [] };
    const details: string[] = [];
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            if (command.action === "history") return { rows, nextOffset: null };
            if (command.action === "read") {
                details.push(command.id);
                return rows.find(({ id }) => id === command.id);
            }
            assert.equal(command.action, "directory");
            return { ...metadata, conversations: rows };
        },
    });
    let finishLoad!: (cache: CloudCatalogueSnapshot) => void;
    const cache = new Promise<CloudCatalogueSnapshot>((resolve) => {
        finishLoad = resolve;
    });
    const records: Record<string, CardRecord> = Object.fromEntries(
        rows.map(({ id }) => [
            JSON.stringify(["chatgpt", owner.accountScope, id]),
            { legacyPlacement: "review", note: "", inputVersion: 0, version: 0 },
        ]),
    );
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => records,
        async save() {},
        catalogueCache: { load: () => cache, async save() {} },
    });
    const base = {
        accountScope: owner.accountScope,
        states: { review: "Review" },
        sessions: [] as BoardSession[],
        archivedSessions: [] as BoardSession[],
        recentReplySort: true,
        columnSorts: {
            review: { field: "recent_reply_at", direction: "desc", version: 1 },
        } as const,
    };
    const initial = await board.snapshot(base, true);
    const sort = (sessions: BoardSession[]) =>
        groupSessionColumns(base, sessions, false).columns[0];
    assert.equal(sort(initial.sessions)?.effectiveField, "created_at");
    finishLoad({
        checkedAt: 1000,
        projects: [],
        conversations: rows.map((row, index) => ({ ...row, recentReplyAt: 200 - index })),
    });
    await cache;
    const reopened = await board.snapshot(base, false);
    const sorted = sort(reopened.sessions);
    assert.equal(sorted?.effectiveField, "recent_reply_at");
    assert.deepEqual(
        sorted?.sessions.map(({ cloudSource }) => cloudSource),
        ["chat", "work"],
    );
    assert(reopened.sessions.every(({ canOpen }) => canOpen === true));
    board.setReplyTargets(
        owner.accountScope,
        reopened.sessions.map(({ id }) => id),
    );
    await board.snapshot(base, false, true);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(details, []);
});

for (const failure of ["pagination", "unread conflict"] as const) {
    test(`the cold board retains a confirmed first-page card after ${failure} until a complete scan omits it`, async () => {
        const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
        const projectId = failure === "pagination" ? "g-p-confirmed" : null;
        const [chat, work] = [null, "tpp"].map((origin, index) =>
            cloudConversation({
                id: `00000000-0000-4000-8000-00000000010${index}`,
                conversation_origin: origin,
                is_archived: false,
                gizmo_id: origin === null ? projectId : null,
            }),
        );
        assert(chat && work);
        let finishHead!: (page: CloudHistoryWindow) => void;
        const head = new Promise<CloudHistoryWindow>((resolve) => {
            finishHead = resolve;
        });
        let startJournal!: () => void;
        const journalStarted = new Promise<void>((resolve) => {
            startJournal = resolve;
        });
        let finishJournal!: () => void;
        const journal = new Promise<void>((resolve) => {
            finishJournal = resolve;
        });
        let incomplete = true;
        let detailReadable = failure === "pagination";
        const opened: (string | null)[] = [];
        const desktop = createDesktopConnection({
            bootstrap: () => null,
            async send() {},
            async sidebar(command) {
                assert.equal(command.kind, "cloud");
                switch (command.action) {
                    case "history":
                        return head;
                    case "directory":
                        return {
                            conversations: [work],
                            issues:
                                incomplete && failure === "pagination" ? ["page unavailable"] : [],
                            conflicts: incomplete && failure === "unread conflict" ? [chat.id] : [],
                            projects: [],
                        };
                    case "read":
                        assert.equal(command.id, chat.id);
                        if (detailReadable) return chat;
                        throw new Error("temporarily unavailable");
                    case "open":
                        assert.equal(command.id, chat.id);
                        opened.push(command.projectId);
                        return null;
                    default:
                        assert.fail("unexpected App command");
                }
            },
        });
        const board = createCloudBoard(desktop, {
            owner: () => owner,
            load: async () => ({}),
            async save() {},
            async pendingWrites() {
                startJournal();
                await journal;
                return [];
            },
        });
        const base = {
            accountScope: owner.accountScope,
            states: {},
            sessions: [] as BoardSession[],
        };
        const scanning = board.snapshot(base, true);
        try {
            await journalStarted;
            finishHead({ rows: [chat, work], nextOffset: 40 });
            await new Promise<void>((resolve) => setImmediate(resolve));
            const early = await board.snapshot(base, false);
            const first = early.sessions.find(({ cloudSource }) => cloudSource === "chat");
            assert(first);
            finishJournal();
            const merged = await scanning;
            assert("cloudIssues" in merged);
            assert.deepEqual(merged.cloudIssues, [
                failure === "pagination" ? "page unavailable" : "1 条云端会话待核对",
            ]);
            assert.equal(merged.sessions.length, 2);
            assert(merged.sessions.some(({ id }) => id === first.id));
            if (!detailReadable) {
                await assert.rejects(board.open(first.id), /temporarily unavailable/);
                assert.deepEqual(opened, []);
                detailReadable = true;
            }
            await board.open(first.id);
            assert.deepEqual(opened, [projectId]);
            incomplete = false;
            const clean = await board.snapshot(base, true);
            assert.deepEqual(
                clean.sessions.map(({ cloudSource }) => cloudSource),
                ["work"],
            );
            assert("cloudIssues" in clean);
            assert.deepEqual(clean.cloudIssues, []);
        } finally {
            finishHead({ rows: [], nextOffset: null });
            finishJournal();
        }
    });
}

test("cached unfinished cloud cards recheck before the first page and catalogue are ready", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const rows = Array.from({ length: 4 }, (_, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000009${index}`,
            is_archived: index === 3,
            conversation_origin: index % 2 ? "tpp" : null,
            update_time: 900,
        }),
    );
    const key = (index: number) => JSON.stringify(["chatgpt", owner.accountScope, rows[index]?.id]);
    const records: Record<string, CardRecord> = Object.fromEntries(
        rows.map((_, index) => [
            key(index),
            {
                note: `Keep ${index}`,
                legacyPlacement: "in_progress",
                phaseKey: JSON.stringify([`turn-${index}`, "in_progress", []]),
                inputKey: `turn-${index}`,
                inputVersion: 1,
                version: 1,
                manual: index === 2,
            },
        ]),
    );
    let addHead!: (value: CloudHistoryWindow) => void;
    const head = new Promise<CloudHistoryWindow>((resolve) => {
        addHead = resolve;
    });
    let releaseCatalogue!: () => void;
    const catalogue = new Promise<void>((resolve) => {
        releaseCatalogue = resolve;
    });
    let historyReads = 0;
    const details: string[] = [];
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            if (command.action === "directory") {
                await catalogue;
                return { conversations: rows, projects: [], issues: [], conflicts: [] };
            }
            if (command.action === "history") {
                historyReads++;
                return head;
            }
            assert.equal(command.action, "read");
            details.push(command.id);
            const index = rows.findIndex(({ id }) => id === command.id);
            const row = rows[index];
            assert(row);
            const turnId = `turn-${index}`;
            const state = index ? "blocked" : "review";
            return {
                ...row,
                activity: {
                    turnId,
                    replyAt: index ? null : 950,
                    phase: {
                        key: JSON.stringify([turnId, state, []]),
                        turnId,
                        state,
                        at: 950,
                        terminal: true,
                        reason: "",
                    },
                },
            };
        },
    });
    const board = createCloudBoard(
        desktop,
        {
            owner: () => owner,
            load: async () => records,
            async save({ id, record }) {
                records[id] = record;
            },
            catalogueCache: {
                load: async () => ({ checkedAt: 900000, conversations: rows, projects: [] }),
                async save() {},
            },
        },
        () => 1000000,
    );
    const base = {
        accountScope: owner.accountScope,
        states: { in_progress: "Running", review: "Review", blocked: "Blocked" },
        sessions: [] as BoardSession[],
        archivedSessions: [] as BoardSession[],
    };
    const full = board.snapshot(base, true);
    try {
        await new Promise<void>((resolve) => setImmediate(resolve));
        const cached = await board.snapshot(base, false, true);
        assert.equal(cached.sessions.length, 3);
        assert(cached.sessions.every(({ presence }) => presence === "cachedUnknown"));
        await new Promise<void>((resolve) => setImmediate(resolve));
        const updated = await board.snapshot(base, false);
        assert("cloudLoading" in updated && updated.cloudLoading);
        assert.deepEqual(
            details,
            rows.slice(0, 2).map(({ id }) => id),
        );
        assert.equal(historyReads, 1);
        assert.deepEqual(
            updated.sessions.map(({ state, note }) => [state, note]),
            [
                ["review", "Keep 0"],
                ["blocked", "Keep 1"],
                [null, "Keep 2"],
            ],
        );
        assert.equal(updated.sessions[0]?.recentReplyAt, 950);
        assert.equal(records[key(2)]?.legacyPlacement, "in_progress");
        assert.equal(records[key(2)]?.version, 1);
        assert.equal(records[key(3)]?.version, 1);
    } finally {
        addHead({ rows: [], nextOffset: null });
        releaseCatalogue();
        await full;
    }
});

test("a reopened board reconciles newly completed turns and older inconsistent ledgers before the catalogue", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const rows = [null, "tpp"].map((conversation_origin, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000010${index}`,
            conversation_origin,
            is_archived: false,
            title: `Confirmed ${index}`,
            update_time: 950,
        }),
    );
    const [chat, work] = rows;
    assert(chat && work);
    const key = (id: string, scope = owner.accountScope) => JSON.stringify(["chatgpt", scope, id]);
    const oldTurn = "running-before-close";
    const turnId = "completed-during-close";
    const running: CardRecord = {
        legacyPlacement: "in_progress",
        inputKey: oldTurn,
        phaseKey: JSON.stringify([oldTurn, "in_progress", []]),
        cloudPhaseAt: 900,
        inputVersion: 1,
        version: 1,
        note: "Keep the saved note",
        priority: "high",
    };
    const otherId = "00000000-0000-4000-8000-00000000010";
    const unconfirmed = { ...running };
    delete unconfirmed.phaseKey;
    const records: Record<string, CardRecord> = {
        [key(chat.id)]: running,
        [key(work.id)]: {
            ...running,
            inputKey: turnId,
            phaseKey: JSON.stringify([turnId, "blocked", []]),
            cloudPhaseAt: 950,
            inputVersion: 2,
            version: 2,
        },
        [key(`${otherId}2`)]: { ...running, manual: true },
        [key(`${otherId}3`, "b".repeat(64))]: running,
        [key(`${otherId}4`)]: unconfirmed,
        '["chatgpt",': running,
    };
    let finish!: () => void;
    const held = new Promise<void>((resolve) => {
        finish = resolve;
    });
    let clock = 1000000;
    const reads: string[] = [];
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            assert.equal(command.accountId, owner.accountId);
            assert.equal(command.userId, owner.userId);
            if (command.action === "history") {
                await held;
                return { rows: [], nextOffset: null };
            }
            assert.equal(command.action, "read");
            assert.equal(command.observe, true);
            reads.push(command.id);
            const row = rows.find(({ id }) => id === command.id);
            assert(row);
            const state = row.id === chat.id ? "review" : "blocked";
            return {
                ...row,
                activity: {
                    turnId,
                    promptAt: 925,
                    replyAt: state === "review" ? 950 : null,
                    phase: {
                        key: JSON.stringify([turnId, state, []]),
                        turnId,
                        state,
                        at: 950,
                        terminal: true,
                        reason: "",
                    },
                },
            };
        },
    });
    const board = createCloudBoard(
        desktop,
        {
            owner: () => owner,
            load: async () => records,
            async save({ id, record, expected }) {
                assert.equal(records[id]?.version, expected);
                records[id] = record;
            },
            async readDirectory() {
                await held;
                return {
                    catalog: {
                        conversations: [],
                        projects: [],
                        issues: [],
                        conflicts: [],
                        complete: true,
                    },
                    checkedAt: clock,
                    pausedUntil: 0,
                };
            },
        },
        () => clock,
    );
    const base = {
        accountScope: owner.accountScope,
        states: { in_progress: "Running", review: "Review", blocked: "Blocked" },
        sessions: [] as BoardSession[],
    };
    const full = board.snapshot(base, true);
    try {
        const before = await board.snapshot(base, false, true);
        assert("cloudLoading" in before && before.cloudLoading);
        assert.deepEqual(before.sessions, []);
        await new Promise<void>((resolve) => setImmediate(resolve));
        const updated = await board.snapshot(base, false);
        assert("cloudLoading" in updated && updated.cloudLoading);
        assert.deepEqual(reads, [chat.id, work.id]);
        assert.deepEqual(
            updated.sessions.map(({ state, note, priority, title, recentReplyAt }) => [
                state,
                note,
                priority,
                title,
                recentReplyAt,
            ]),
            [
                ["review", running.note, "high", "Confirmed 0", 950],
                ["blocked", running.note, "high", "Confirmed 1", null],
            ],
        );
        assert.equal(records[key(chat.id)]?.inputVersion, 2);
        assert.equal(records[key(work.id)]?.inputVersion, 2);
        assert.equal(records[key(work.id)]?.version, 3);
    } finally {
        finish();
        await full;
    }
    records[key(`${otherId}5`)] = running;
    clock += 8000;
    const settled = await board.snapshot(base, false, true);
    assert.deepEqual(
        settled.sessions.map(({ state }) => state),
        ["review", "blocked"],
    );
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(reads, [chat.id, work.id]);
});

test("external Chat and Work turns update visible cards before a stale initial catalogue settles", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    let clock = 1000000;
    const original = [null, "tpp"].map((conversation_origin, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000009${index}`,
            is_archived: false,
            conversation_origin,
            update_time: 990,
        }),
    );
    let head = original;
    let finish!: () => void;
    const scanning = new Promise<void>((resolve) => {
        finish = resolve;
    });
    const pages: [boolean, number][] = [];
    const details: string[] = [];
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            switch (command.action) {
                case "directory":
                    await scanning;
                    return { conversations: original, projects: [], issues: [], conflicts: [] };
                case "history":
                    pages.push([command.archived, command.offset]);
                    return { rows: head, nextOffset: 40 };
                case "read": {
                    details.push(command.id);
                    const row = head.find(({ id }) => id === command.id);
                    assert(row);
                    return {
                        ...row,
                        activity: {
                            turnId: "browser-turn",
                            replyAt: null,
                            phase: {
                                key: `["browser-turn","${row.running ? "in_progress" : "blocked"}",[]]`,
                                turnId: "browser-turn",
                                state: row.running ? "in_progress" : "blocked",
                                at: clock / 1000,
                                terminal: !row.running,
                                reason: "",
                            },
                        },
                    };
                }
                default:
                    assert.fail("unexpected App command");
            }
        },
    });
    const records: Record<string, CardRecord> = {};
    const board = createCloudBoard(
        desktop,
        {
            owner: () => owner,
            load: async () => records,
            async save({ id, record }) {
                records[id] = record;
            },
        },
        () => clock,
    );
    const base = {
        accountScope: owner.accountScope,
        states: { in_progress: "Running", blocked: "Blocked", review: "Review" },
        sessions: [] as BoardSession[],
    };
    let publications = 0;
    const stop = board.subscribe(() => publications++);
    const full = board.snapshot(base, true);
    try {
        await new Promise<void>((resolve) => setImmediate(resolve));
        const initial = await board.snapshot(base, false, true);
        assert.deepEqual(
            initial.sessions.map(({ cloudSource, state, version, reason }) => [
                cloudSource,
                state,
                version,
                reason,
            ]),
            [
                ["chat", "review", 0, undefined],
                ["work", "review", 0, undefined],
            ],
        );
        assert.deepEqual(records, {});
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.deepEqual(pages, [[false, 0]], "the first page was fetched twice");
        assert.deepEqual(details, []);
        clock += 12000;
        head = original.map((row) => ({ ...row, running: row.origin === null, updatedAt: 1012 }));
        await board.snapshot(base, false, true);
        await new Promise<void>((resolve) => setImmediate(resolve));
        const updated = await board.snapshot(base, false);
        const placement = (snapshot: typeof base) =>
            snapshot.sessions.map(({ cloudSource, state }) => [cloudSource, state]);
        assert("cloudLoading" in updated && updated.cloudLoading);
        assert.deepEqual(placement(updated), [
            ["chat", "in_progress"],
            ["work", "blocked"],
        ]);
        assert.deepEqual(pages, [
            [false, 0],
            [false, 0],
        ]);
        assert.deepEqual(
            details,
            original.map(({ id }) => id),
        );
        assert.equal(publications, 3, "both confirmed turns must be published");
        finish();
        assert.deepEqual(placement(await full), placement(updated));
        assert.deepEqual(
            (await board.snapshot(base, false)).sessions.map(({ updatedAt }) => updatedAt),
            [1012, 1012],
        );
    } finally {
        finish();
        stop();
    }
});

test("App-acknowledged drafts appear before history and use the same card after confirmation", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const project = { id: "g-p-draft-project", title: "Project" };
    const rows = [null, "tpp"].map((origin, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000009${index}`,
            title: `App title ${index}`,
            conversation_origin: origin,
            gizmo_id: index === 0 ? project.id : null,
            is_archived: false,
        }),
    );
    const [chat, work] = rows;
    assert(chat && work);
    let clock = 1000000;
    const chatDraft = `local-chatgpt:${work.id}`;
    const workDraft = `local-chatgpt:${chat.id}`;
    const records: Record<string, CardRecord> = {};
    const details: string[] = [];
    const cached: string[] = [];
    const submittedPhase = (id: string, draftId: string) => {
        const isChat = id === chat.id;
        assert.equal(draftId, isChat ? chatDraft : workDraft);
        cached.push(id);
        const terminal = !isChat || clock >= 1010000;
        const state = terminal ? "review" : "in_progress";
        const turnId = draftId.slice("local-chatgpt:".length);
        const at = !isChat ? 1002 : terminal ? 1008 : 1001;
        return {
            turnId,
            promptAt: 1001,
            replyAt: terminal ? at : null,
            phase: {
                key: JSON.stringify([turnId, state, []]),
                turnId,
                state,
                at,
                terminal,
                reason: "",
            },
        };
    };
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            if (command.kind === "context") return { ...owner, sections: [] };
            assert.equal(command.kind, "cloud");
            if (command.action === "history") return { rows: [], nextOffset: null };
            if (command.action === "submitted-activity")
                return submittedPhase(command.id, command.draftId);
            if (command.action === "open") {
                assert.equal(command.id, chat.id);
                assert.equal(command.projectId, project.id);
                return null;
            }
            assert.equal(command.action, "read");
            details.push(command.id);
            throw new Error("detail unavailable");
        },
    });
    const board = createCloudBoard(
        desktop,
        {
            owner: () => owner,
            readDirectory: async () => ({
                catalog: {
                    conversations: clock === 1000000 ? [] : rows,
                    projects: [project],
                    issues: [],
                    conflicts: [],
                    complete: true,
                },
                checkedAt: clock,
                pausedUntil: 1060000,
            }),
            load: async () => records,
            async save({ id, record, expected }) {
                assert.equal(records[id]?.version ?? 0, expected);
                records[id] = record;
            },
        },
        () => clock,
    );
    const base = {
        accountScope: owner.accountScope,
        states: { in_progress: "Running", review: "Review" },
        sessions: [] as BoardSession[],
    };
    assert.deepEqual((await board.snapshot(base, true, true)).sessions, []);
    const generation = board.generation();
    assert(generation);
    const draft = { mode: "chat", projectId: project.id, draftId: chatDraft } as const;
    clock = 1003000;
    assert.equal(board.followSubmission("retired", chat.id, draft), false);
    assert(board.followSubmission(generation, chat.id, draft));
    assert(
        board.followSubmission(generation, work.id, {
            mode: "work",
            projectId: null,
            draftId: workDraft,
        }),
    );
    assert.equal(board.followSubmission(generation, chat.id, draft), false);

    await new Promise<void>((resolve) => setImmediate(resolve));
    const submitted = (await board.snapshot(base, false, true)).sessions;
    assert.deepEqual(
        submitted.map(({ cloudSource, cloudProject, canOpen, canRename, canArchive }) => [
            cloudSource,
            cloudProject,
            canOpen,
            canRename,
            canArchive,
        ]),
        [
            ["chat", "Project", true, false, false],
            ["work", undefined, true, false, false],
        ],
    );
    assert.deepEqual(
        submitted.map(({ state }) => state),
        ["in_progress", "review"],
    );
    const pendingChat = submitted[0];
    assert(pendingChat);
    assert.equal((await board.open(pendingChat.id)).threadId, chat.id);
    const { id, version, inputVersion, sectionVersion } = pendingChat;
    await assert.rejects(
        board.edit(
            base,
            { id, version, inputVersion, sectionVersion, intent: "save-note", note: "Keep" },
            true,
        ),
        /等 App 同步新会话/,
    );
    assert.equal(
        (
            await board.changeConversation(
                pendingChat,
                { kind: "rename", title: "Edit", previousTitle: pendingChat.title },
                "route",
            )
        ).status,
        "rejected",
    );
    assert.deepEqual(details, []);

    clock = 1011000;
    await board.snapshot(base, false, true);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(
        (await board.snapshot(base, false)).sessions.map(({ state }) => state),
        ["review", "review"],
    );
    assert.deepEqual(cached, [chat.id, work.id, chat.id]);
    assert.deepEqual(details, []);

    clock = 1060000;
    const confirmed = (await board.snapshot(base, true, true)).sessions;
    assert.deepEqual(
        confirmed.map(({ id }) => id),
        submitted.map(({ id }) => id),
    );
    assert.deepEqual(
        confirmed.map(({ title, note, canRename }) => [title, note, canRename]),
        [
            ["App title 0", "", true],
            ["App title 1", "", true],
        ],
    );
    board.invalidate();
    assert.equal(board.followSubmission(generation, chat.id, draft), false);
});

test("submitted Chat and Work merge by ID even when their exact reads overtake the cold catalogue", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const [chat, work] = [null, "tpp"].map((origin, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000008${index}`,
            title: "Previous title",
            conversation_origin: origin,
            is_archived: false,
        }),
    );
    assert(chat && work);
    let finishHistory!: () => void;
    const history = new Promise<void>((resolve) => {
        finishHistory = resolve;
    });
    let finishDirectory!: () => void;
    const directory = new Promise<CloudDirectory>((resolve) => {
        finishDirectory = () =>
            resolve({ conversations: [chat], projects: [], issues: [], conflicts: [] });
    });
    let finishWork!: () => void;
    const readingWork = new Promise<void>((resolve) => {
        finishWork = resolve;
    });
    const reads: string[] = [];
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            if (command.action === "history") {
                await history;
                return { rows: [chat], nextOffset: null };
            }
            if (command.action === "directory") return directory;
            assert.equal(command.action, "read");
            if (command.id === work.id) await readingWork;
            else assert.equal(command.id, chat.id);
            reads.push(command.id);
            return cloudConversation(
                {
                    conversation_id: command.id,
                    conversation_origin: command.id === chat.id ? chat.origin : work.origin,
                    is_archived: false,
                    title: "App detail",
                    async_status: 3,
                    current_node: "prompt",
                    mapping: {
                        prompt: {
                            parent: null,
                            message: { id: "prompt", author: { role: "user" } },
                        },
                    },
                },
                true,
            );
        },
    });
    const records: Record<string, CardRecord> = {};
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => records,
        async save({ id, record }) {
            records[id] = record;
        },
    });
    const base = {
        accountScope: owner.accountScope,
        states: { in_progress: "Running" },
        sessions: [] as BoardSession[],
    };
    const full = board.snapshot(base, true);
    try {
        const generation = board.generation();
        assert(generation);
        assert.equal(board.followSubmission("retired", chat.id), false);
        assert(board.followSubmission(generation, chat.id));
        await new Promise<void>((resolve) => setImmediate(resolve));
        const first = await board.snapshot(base, false);
        assert("cloudLoading" in first && first.cloudLoading);
        assert.deepEqual(
            first.sessions.map(({ title, state }) => [title, state]),
            [["App detail", "in_progress"]],
        );
        finishHistory();
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal((await board.snapshot(base, false)).sessions[0]?.title, "App detail");
        assert(board.followSubmission(generation, work.id));
        finishDirectory();
        const afterDirectory = await full;
        assert.deepEqual(
            afterDirectory.sessions.map(({ title }) => title),
            ["App detail"],
        );
        assert.deepEqual(reads, [chat.id]);
        finishWork();
        await new Promise<void>((resolve) => setImmediate(resolve));
        const afterWork = await board.snapshot(base, false);
        assert.deepEqual(
            afterWork.sessions.map(({ cloudSource, state }) => [cloudSource, state]),
            [
                ["chat", "in_progress"],
                ["work", "in_progress"],
            ],
        );
        assert.deepEqual(reads, [chat.id, work.id]);
    } finally {
        finishHistory();
        finishDirectory();
        finishWork();
    }
});

test("loaded Chat and Work phases update their cards during App limits without replaying stale turns", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const savedTurn = "00000000-0000-4000-8000-000000000073";
    const missedTurn = "00000000-0000-4000-8000-000000000074";
    const turnId = "00000000-0000-4000-8000-000000000075";
    const nextTurn = "00000000-0000-4000-8000-000000000076";
    const staleTurn = "00000000-0000-4000-8000-000000000077";
    const quickTurn = "00000000-0000-4000-8000-000000000078";
    const reopenedTurn = "00000000-0000-4000-8000-000000000079";
    const phases = new Map([
        [missedTurn, { at: 998, promptAt: 997 }],
        [turnId, { at: 1001, promptAt: 1000 }],
        [nextTurn, { at: 1004 }],
        [staleTurn, { at: 1003 }],
        [quickTurn, { at: 1007, promptAt: 1006 }],
        [reopenedTurn, { at: 1012, promptAt: 999 }],
    ]);
    const rows = [null, "tpp"].map((origin, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000007${index}`,
            conversation_origin: origin,
            title: `Title ${index}`,
            is_archived: false,
            async_status: 3,
        }),
    );
    const keys = rows.map(({ id }) => JSON.stringify(["chatgpt", owner.accountScope, id]));
    const records: Record<string, CardRecord> = Object.fromEntries(
        keys.map((id) => [
            id,
            {
                legacyPlacement: "in_progress",
                inputKey: savedTurn,
                phaseKey: JSON.stringify([savedTurn, "in_progress", []]),
                cloudPhaseAt: 995,
                inputVersion: 1,
                version: 1,
                note: "Keep",
                priority: "high",
            },
        ]),
    );
    const reads: string[] = [];
    let pendingReads = 0;
    const loadedPhase = (id: string, input: string, terminal: boolean, waitForTerminal?: true) => {
        reads.push(id);
        if (terminal && input === nextTurn) {
            assert.equal(waitForTerminal, true);
            return {
                turnId: input,
                replyAt: id === rows[0]?.id ? null : 1000,
                phase: {
                    turnId: input,
                    key: JSON.stringify([input, "blocked", ["failed"]]),
                    state: "blocked",
                    at: 1005,
                    terminal: true,
                    reason: "本轮请求失败，需要处理后重试。",
                },
            };
        }
        const state = terminal ? "review" : "in_progress";
        const seen = phases.get(input);
        assert(seen);
        return {
            turnId: input,
            promptAt: seen.promptAt,
            replyAt: terminal ? seen.at : null,
            phase: {
                turnId: input,
                key: JSON.stringify([input, state, []]),
                state,
                at: seen.at,
                terminal,
                reason: "",
            },
        };
    };
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            if (command.action === "history") return { rows, nextOffset: null };
            assert.equal(command.action, "loaded-activity");
            return loadedPhase(
                command.id,
                command.hint.turnId,
                command.hint.terminal,
                command.waitForTerminal,
            );
        },
    });
    let generation: string | undefined;
    let clock = 1000000;
    const board = createCloudBoard(
        desktop,
        {
            owner: () => owner,
            publishGeneration: (value) => {
                generation = value;
            },
            readDirectory: async () => ({
                catalog: {
                    conversations: rows,
                    projects: [],
                    issues: [],
                    conflicts: [],
                    complete: false,
                },
                checkedAt: clock,
                pausedUntil: 1060000,
            }),
            load: async () => records,
            async save({ id, expected, record }) {
                assert.equal(records[id]?.version, expected);
                records[id] = record;
            },
            pendingWrites: async () => {
                pendingReads++;
                return [];
            },
            observeArchive: () => assert.fail("loaded completion changed archive observation"),
        },
        () => clock,
    );
    const base = {
        accountScope: owner.accountScope,
        states: {
            review: "Review",
            in_progress: "Running",
            deferred: "Deferred",
            blocked: "Blocked",
        },
        sessions: [] as BoardSession[],
    };
    await board.snapshot(base, true);
    const activeGeneration = generation;
    assert(activeGeneration);
    const initialPendingReads = pendingReads;
    const display = async () => {
        const { sessions } = await board.snapshot(base, false);
        return sessions.map(({ title, state, note, recentReplyAt, priority }) => [
            title,
            state,
            note,
            recentReplyAt,
            priority,
        ]);
    };
    const follow = async (input: string, terminal: boolean, expected = true) => {
        for (const { id } of rows)
            assert.equal(
                board.followTurn(
                    activeGeneration,
                    { ...owner, threadId: id },
                    { turnId: input, terminal },
                ),
                expected,
            );
        await new Promise<void>((resolve) => setImmediate(resolve));
        return display();
    };
    const expected = (state: string) =>
        rows.map(({ title }) => [title, state, "Keep", 1001, "high"]);
    const inspect = (input: string, previouslyRunning?: true) =>
        Promise.all(
            rows.map(({ id }) =>
                board.inspectCompletion(
                    activeGeneration,
                    { ...owner, threadId: id },
                    input,
                    previouslyRunning,
                ),
            ),
        );
    await inspect(missedTurn);
    assert.deepEqual(
        await display(),
        rows.map(({ title }) => [title, "review", "Keep", 998, "high"]),
    );
    const archiveActions = async () =>
        (await board.snapshot(base, false, true)).sessions.map(
            ({ canArchive, cloudArchiveTurn }) => [canArchive, cloudArchiveTurn],
        );
    assert.deepEqual(
        await archiveActions(),
        rows.map(() => [true, { turnId: missedTurn, endedAt: 998 }]),
    );
    clock = 1002000;
    assert.deepEqual(await follow(turnId, true), expected("review"));

    clock = 1005000;
    assert.deepEqual(await follow(turnId, false, false), expected("review"));
    assert.deepEqual(await follow(nextTurn, false), expected("in_progress"));
    assert.deepEqual(
        await archiveActions(),
        rows.map(() => [false, undefined]),
    );
    assert.deepEqual(await follow(staleTurn, false), expected("in_progress"));
    assert.deepEqual(
        keys.map((key) => [records[key]?.inputKey, records[key]?.cloudPhaseAt]),
        rows.map(() => [nextTurn, 1004]),
    );
    await inspect(nextTurn, true);
    assert.deepEqual(await display(), expected("blocked"));
    assert.deepEqual(
        await archiveActions(),
        rows.map(() => [true, { turnId: nextTurn, endedAt: 1005 }]),
    );
    const manualKey = keys[1];
    assert(manualKey);
    const manual = records[manualKey];
    assert(manual);
    const { execution: _historicalExecution, ...legacy } = manual;
    records[manualKey] = { ...legacy, legacyPlacement: "deferred", manual: true, selectedAt: 1010 };
    clock = 1012000;
    const finished = rows.map(({ title }, index) => [
        title,
        index === 0 ? "review" : "deferred",
        "Keep",
        1007,
        "high",
    ]);
    await inspect(quickTurn);
    await inspect(reopenedTurn);
    assert.deepEqual(await display(), finished);
    assert.deepEqual(
        keys.map((key) => [records[key]?.inputKey, records[key]?.cloudPhaseAt]),
        [
            [quickTurn, 1007],
            [nextTurn, 1005],
        ],
    );
    assert.deepEqual(reads, Array.from({ length: 7 }, () => rows.map(({ id }) => id)).flat());
    assert.equal(pendingReads, initialPendingReads);
});

test("the visible task sidebar merges a completed cloud scan into its latest native snapshot", async () => {
    const { board, base, owner, resolve } = deferredCatalog();
    type NativeSnapshot = ReturnType<BoardService["snapshot"]>;
    let native = { ...base, taskSidebar: true } as unknown as NativeSnapshot;
    let update!: (snapshot: NativeSnapshot) => void;
    const sidebar = createTaskSidebarBoard(
        {
            accountScope: () => owner.accountScope,
            cloudAccount: () => owner,
            snapshot: () => native,
            subscribe(listener) {
                update = listener;
                listener(native);
                return () => true;
            },
            async request() {
                assert.fail("sidebar issued a write");
            },
            async refresh() {
                assert.fail("cloud publication re-fetched native sessions");
            },
        },
        board,
    );
    const rendered: string[][] = [];
    const stop = sidebar.subscribe(
        (data) =>
            rendered.push(data.sessions.map(({ cloudSource, title }) => cloudSource ?? title)),
        () => true,
    );
    try {
        assert.deepEqual(rendered.at(-1), ["Native session"]);
        native = {
            ...native,
            sessions: native.sessions.map((card) => ({ ...card, title: "Updated native" })),
        };
        update(native);
        await new Promise<void>((done) => setImmediate(done));
        assert.deepEqual(rendered.at(-1), ["Updated native"]);
        resolve();
        await new Promise<void>((done) => setImmediate(done));
        assert.deepEqual(rendered.at(-1), ["Updated native", "chat", "work"]);
    } finally {
        stop();
        resolve();
    }
});

test("a visible Chat or Work reaches the sidebar before history lists it", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const project = "g-p-current";
    const rows = [null, "tpp"].map((conversation_origin, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000008${index}`,
            title: `Existing ${index}`,
            conversation_origin,
            gizmo_id: project,
            is_archived: false,
            update_time: 800,
        }),
    );
    const [chat, work] = rows;
    assert(chat && work);
    let release!: () => void;
    const held = new Promise<void>((done) => {
        release = done;
    });
    const reads: string[] = [];
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            assert.equal(command.accountId, owner.accountId);
            if (command.action === "history") {
                await held;
                return { rows: [], nextOffset: null };
            }
            assert.equal(command.action, "read");
            assert.equal(command.observe, true);
            reads.push(command.id);
            return rows.find(({ id }) => id === command.id);
        },
    });
    const board = createCloudBoard(
        desktop,
        {
            owner: () => owner,
            load: async () => ({}),
            async save() {
                assert.fail("opening old history changed its board record");
            },
            async readDirectory() {
                await held;
                return {
                    catalog: {
                        conversations: [],
                        projects: [],
                        issues: [],
                        conflicts: [],
                        complete: true,
                    },
                    checkedAt: 1000000,
                    pausedUntil: 0,
                };
            },
        },
        () => 1000000,
    );
    const base = {
        accountScope: owner.accountScope,
        states: { in_progress: "In progress" },
        sessions: [] as BoardSession[],
    };
    const visible = (scope: string, id: ThreadId) => ({ accountScope: scope, threadId: id });
    const full = board.snapshot(base, true);
    try {
        assert.deepEqual((await board.snapshot(base, false)).sessions, []);
        board.followVisibleConversation(visible("b".repeat(64), chat.id));
        assert.deepEqual(reads, []);
        for (const { id } of rows) {
            const selected = visible(owner.accountScope, id);
            board.followVisibleConversation(selected);
            await new Promise<void>((done) => setImmediate(done));
            board.followVisibleConversation(selected);
        }
        const beforeHistory = await board.snapshot(base, false);
        assert("cloudLoading" in beforeHistory && beforeHistory.cloudLoading);
        assert.deepEqual(reads, [chat.id, work.id]);
        assert.deepEqual(
            beforeHistory.sessions.map(({ cloudSource, projectId, state }) => [
                cloudSource,
                projectId,
                state,
            ]),
            [
                ["chat", cloudProjectKey(project), null],
                ["work", cloudProjectKey(project), null],
            ],
        );
    } finally {
        release();
        await full;
    }
});

test("recent cloud cards accept writes and retain exact receipts across a stale directory read", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const [chat, work] = [null, "tpp"].map((origin, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000007${index}`,
            is_archived: false,
            conversation_origin: origin,
        }),
    );
    assert(chat && work);
    const project = { id: "g-p-confirmed", title: "Confirmed project" };
    const exact = { ...chat, projectId: project.id };
    let complete!: (directory: CloudDirectory) => void;
    const directory = new Promise<CloudDirectory>((resolve) => {
        complete = resolve;
    });
    let finishRestore!: () => void;
    const restoring = new Promise<void>((resolve) => {
        finishRestore = resolve;
    });
    const opened: (string | null)[] = [];
    const reads: string[] = [];
    const changes: CloudChange[] = [];
    const archived = { ...work, archived: true };
    const archive: CloudChange = { kind: "archive", archived: true, updatedAt: 0 };
    let staleReceipts: PendingCloudWrite[] = [];
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            if (command.kind === "context") return { ...owner, sections: [] };
            assert.equal(command.kind, "cloud");
            switch (command.action) {
                case "directory":
                    return directory;
                case "history":
                    return { rows: command.archived ? [] : [chat, work], nextOffset: null };
                case "read":
                    reads.push(command.id);
                    assert.equal(command.id, chat.id);
                    return exact;
                case "change": {
                    const { change, id } = command;
                    changes.push(change);
                    if (change.kind === "rename") {
                        assert.equal(id, chat.id);
                        return { status: "confirmed", row: { ...exact, title: change.title } };
                    }
                    assert.equal(change.kind, "archive");
                    assert.equal(id, work.id);
                    if (change.archived) return { status: "confirmed", row: archived };
                    await restoring;
                    return { status: "confirmed", row: work };
                }
                case "open":
                    assert.equal(command.id, chat.id);
                    opened.push(command.projectId);
                    return null;
                default:
                    assert.fail("unexpected cloud command");
            }
        },
    });
    const records: Record<string, CardRecord> = {};
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => records,
        async save(update) {
            records[update.id] = update.record;
        },
        pendingWrites: async () => staleReceipts,
    });
    const base = {
        accountScope: owner.accountScope,
        states: {},
        sessions: [] as BoardSession[],
        archivedSessions: [] as BoardSession[],
    };
    let stop!: () => void;
    const published = new Promise<void>((resolve) => {
        stop = board.subscribe(resolve);
    });
    const full = board.snapshot(base, true);
    try {
        await published;
        const recent = await board.snapshot(base, false, true);
        assert.deepEqual(
            recent.sessions.map(({ cloudSource }) => cloudSource),
            ["chat", "work"],
        );
        const [card, workCard] = recent.sessions;
        assert(card && workCard);
        assert(card.canOpen && card.canRename && workCard.canArchive);
        const destination = await board.open(card.id);
        assert("cloud" in destination);
        assert.equal(destination.projectId, project.id);
        assert.deepEqual(opened, [project.id]);
        await board.edit(base, {
            ...sessionRevision(card),
            intent: "save-note",
            note: "Saved before history",
        });
        const rename: CloudChange = { kind: "rename", title: "Renamed", previousTitle: card.title };
        const confirmed = await Promise.race([
            Promise.all([
                board.changeConversation(card, rename, "board"),
                board.changeConversation(workCard, archive, "board"),
            ]),
            new Promise<null>((resolve) => setImmediate(() => resolve(null))),
        ]);
        assert.deepEqual(
            confirmed?.map(({ status }) => status),
            ["confirmed", "confirmed"],
        );
        const beforeDirectory = await board.snapshot(base, false);
        assert.equal(beforeDirectory.sessions[0]?.title, "Renamed");
        assert.equal(beforeDirectory.archivedSessions[0]?.id, workCard.id);
        const archivedCard = (await board.snapshot(base, false, true)).archivedSessions[0];
        assert(archivedCard?.canRestore);
        assert.equal(archivedCard.canRename, false);
        const rejected = await board.changeConversation(
            archivedCard,
            { ...rename, previousTitle: archivedCard.title },
            "board",
        );
        assert.equal(rejected.status, "rejected");
        assert.match(rejected.message, /请先恢复会话/);
        const restore: CloudChange = { ...archive, archived: false };
        const restored = board.changeConversation(archivedCard, restore, "board");
        staleReceipts = [{ id: work.id, change: archive, receipt: "archive" }];
        complete({ conversations: [exact, work], projects: [project], issues: [], conflicts: [] });
        const current = await full;
        assert.equal(current.sessions[0]?.note, "Saved before history");
        assert.equal(current.sessions[0]?.cloudProject, project.title);
        assert.deepEqual(
            current.sessions.map(({ title }) => title),
            ["Renamed"],
        );
        assert.equal(current.archivedSessions[0]?.id, workCard.id);
        assert.deepEqual(reads, [chat.id, chat.id]);
        finishRestore();
        assert.equal((await restored).status, "confirmed");
        const final = await board.snapshot(base, false);
        assert.deepEqual(
            final.sessions.map(({ id }) => id),
            [card.id, workCard.id],
        );
        assert.deepEqual(final.archivedSessions, []);
        assert.deepEqual(changes, [rename, archive, restore]);
    } finally {
        stop();
        finishRestore();
        complete({ conversations: [], projects: [], issues: [], conflicts: [] });
    }
});

function completedCloudRow(row: CloudConversation): CloudConversation {
    const turnId = row.id;
    return {
        ...row,
        activity: {
            turnId,
            promptAt: 9,
            replyAt: 10,
            phase: {
                turnId,
                at: 10,
                terminal: true,
                state: "review",
                reason: "",
                key: JSON.stringify([turnId, "review", []]),
            },
        },
    };
}

test("an exact cloud edit read cannot replace a running turn with a stale completion", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const row = cloudConversation({
        id: "00000000-0000-4000-8000-000000000091",
        is_archived: false,
    });
    const id = JSON.stringify(["chatgpt", owner.accountScope, row.id]);
    const prior: CardRecord = {
        note: "",
        version: 1,
        inputVersion: 1,
        inputKey: "active",
        phaseKey: "active",
        cloudPhaseAt: 1000,
        execution: {
            key: "active",
            turnId: "active",
            state: "in_progress",
            at: 1000,
            terminal: false,
            reason: "",
        },
    };
    const directory = { conversations: [row], projects: [], issues: [], conflicts: [] };
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            if (command.kind === "context") return { ...owner, sections: [] };
            assert.equal(command.kind, "cloud");
            if (command.action === "history") return { rows: [], nextOffset: null };
            if (command.action === "directory") return directory;
            assert.equal(command.action, "read");
            return {
                ...row,
                activity: {
                    turnId: "older",
                    promptAt: 999,
                    replyAt: 1001,
                    phase: {
                        key: "older",
                        turnId: "older",
                        state: "review",
                        at: 1001,
                        terminal: true,
                        reason: "",
                    },
                },
            };
        },
    });
    let saved = prior;
    const board = createCloudBoard(
        desktop,
        {
            owner: () => owner,
            load: async () => ({ [id]: saved }),
            async save({ record }) {
                saved = record;
            },
        },
        () => 1020000,
    );
    const base = {
        accountScope: owner.accountScope,
        states: { in_progress: "Running", review: "Review" },
        sessions: [] as BoardSession[],
    };
    const [card] = (await board.snapshot(base, true)).sessions;
    assert(card);
    const resumed = await board.edit(base, {
        ...sessionRevision(card),
        intent: "resume-automatic",
        note: "keep",
    });
    assert.equal(resumed.session.state, "in_progress");
    assert.deepEqual(saved.execution, prior.execution);
    await assert.rejects(
        board.edit(base, { ...sessionRevision(resumed.session), intent: "defer" }),
        /执行尚未结束/,
    );
    assert.deepEqual(saved.execution, prior.execution);
});

for (const origin of [null, "tpp"] as const) {
    test(`${origin ?? "Chat"} retires a stale card as soon as a rejected write reads an uncertain interruption`, async () => {
        const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
        const row = cloudConversation({
            id: "00000000-0000-4000-8000-000000000091",
            is_archived: false,
            conversation_origin: origin,
            update_time: 1000,
        });
        const peer = cloudConversation({
            id: "00000000-0000-4000-8000-000000000092",
            is_archived: false,
            conversation_origin: origin === "tpp" ? null : "tpp",
            update_time: 1,
        });
        const id = JSON.stringify(["chatgpt", owner.accountScope, row.id]);
        const active = {
            turnId: row.id,
            state: "in_progress",
            at: 995,
            terminal: false,
            key: JSON.stringify([row.id, "in_progress", []]),
            reason: "",
        } as const;
        const original: CardRecord = {
            note: "keep",
            version: 1,
            inputVersion: 1,
            inputKey: row.id,
            phaseKey: active.key,
            execution: active,
            cloudPhaseAt: active.at,
        };
        let saved = original;
        let now = 1000000;
        let reads = 0;
        let activity: NonNullable<CloudConversation["activity"]> = {
            turnId: row.id,
            promptAt: 995,
            phase: null,
            replyAt: null,
            unattributedInterruptionAt: 1002,
        };
        const read = async () => {
            reads++;
            return { ...row, activity };
        };
        const desktop = createDesktopConnection({
            bootstrap: () => null,
            async send() {},
            async sidebar(command) {
                assert.equal(command.kind, "cloud");
                if (command.action === "history") return { rows: [], nextOffset: null };
                if (command.action === "directory")
                    return { conversations: [row, peer], projects: [], issues: [], conflicts: [] };
                if (command.action === "change")
                    return confirmCloudMutation(command.change, {
                        read,
                        send: async () => assert.fail("a recovering card sent a write"),
                        current() {},
                        pause: async () => assert.fail(),
                    });
                assert.equal(command.action, "read");
                return read();
            },
        });
        const board = createCloudBoard(
            desktop,
            {
                owner: () => owner,
                load: async () => ({ [id]: saved }),
                async save({ record }) {
                    saved = record;
                },
            },
            () => now,
        );
        const base = {
            accountScope: owner.accountScope,
            states: { in_progress: "Running", review: "Review" },
            sessions: [] as BoardSession[],
            recoveringSessions: [] as RecoveringSession[],
        };
        const initial = await board.snapshot(base, true);
        const stale = initial.sessions.find((card) => card.id === id);
        assert(stale?.priorityRevision);
        now = 1006000;
        const receipt = await board.changeConversation(
            stale,
            { kind: "rename", title: "Changed", previousTitle: stale.title },
            "board",
        );
        assert.equal(receipt.status, "rejected");
        assert.match(receipt.message, /中断原因尚未确认/);
        const recovering = await board.snapshot(base, false);
        assert.equal(recovering.recoveringSessions[0]?.id, id);
        assert.equal(recovering.recoveringSessions[0]?.lastState, "in_progress");
        assert.deepEqual(
            recovering.sessions.map((card) => card.threadId),
            [peer.id],
        );
        assert.equal((await board.snapshot(base, true)).recoveringSessions[0]?.id, id);
        assert.equal(saved, original);
        await assert.rejects(board.open(id), /中断原因尚未确认/);
        await assert.rejects(
            board.priority(id, {
                ...stale.priorityRevision,
                accountScope: owner.accountScope,
                kind: "cloud",
                value: "high",
            }),
            /中断原因尚未确认/,
        );
        await assert.rejects(
            board.edit(base, {
                ...sessionRevision(stale),
                intent: "save-note",
                note: "outdated form",
            }),
            /中断原因尚未确认/,
        );
        await assert.rejects(
            board.changeConversation(
                stale,
                { kind: "archive", archived: true, updatedAt: 1000 },
                "board",
            ),
            /中断原因尚未确认/,
        );
        function completion(at: number) {
            return {
                turnId: row.id,
                promptAt: 995,
                replyAt: at,
                phase: {
                    ...active,
                    key: JSON.stringify([row.id, "review", []]),
                    state: "review",
                    terminal: true,
                    at,
                },
            } as const;
        }
        activity = completion(1001);
        now += 10000;
        await board.observeInBackground();
        assert.equal(saved, original);
        assert.equal((await board.snapshot(base, false)).recoveringSessions.length, 1);
        activity = completion(1003);
        now += 10000;
        await board.observeInBackground();
        const recovered = await board.snapshot(base, false);
        assert(reads >= 3);
        assert.equal(recovered.recoveringSessions.length, 0);
        assert.equal(recovered.sessions.find((card) => card.id === id)?.state, "review");
        assert.equal(saved.note, "keep");
    });
}

const inaccessibleCloudRows = [
    {
        reason: "archive",
        update: { archived: true },
        error: /无法编辑此云端会话/,
    },
    {
        reason: "interruption",
        update: {
            activity: {
                turnId: "00000000-0000-4000-8000-000000000098",
                phase: null,
                replyAt: null,
                unattributedInterruptionAt: 1001,
            },
        },
        error: /中断原因尚未确认/,
    },
] satisfies { reason: string; update: Partial<CloudConversation>; error: RegExp }[];

const metadataChanges = {
    rename: { path: "/api/cloud-rename", input: { title: "Changed", previousTitle: "Original" } },
    project: {
        path: "/api/cloud-project-move",
        input: { projectId: "g-p-next", previousProjectId: null },
    },
    archive: { path: "/api/archive", input: { updatedAt: 10 } },
    restore: { path: "/api/archive-restore", input: {} },
};

for (const origin of [null, "tpp"] as const) {
    for (const [kind, operation] of Object.entries(metadataChanges)) {
        test(`${origin === null ? "Chat" : "Work"} ${kind} rejects a confirmation from a previous workspace visit`, async () => {
            const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
            const base = {
                accountScope: owner.accountScope,
                states: {},
                sessions: [] as BoardSession[],
                archivedSessions: [] as BoardSession[],
            };
            let row = cloudConversation({
                id: "00000000-0000-4000-8000-000000000099",
                conversation_origin: origin,
                title: "Original",
                is_archived: kind === "restore",
                update_time: 10,
            });
            let enabled = true;
            let menuReads = 0;
            const changes: CloudChange[] = [];
            const desktop = createDesktopConnection({
                bootstrap: () => null,
                async send() {},
                async sidebar(command) {
                    assert.equal(command.kind, "cloud");
                    if (command.action === "history") return { rows: [], nextOffset: null };
                    if (command.action === "directory")
                        return { conversations: [row], projects: [], issues: [], conflicts: [] };
                    if (command.action === "read") return row;
                    if (command.action === "project-targets") {
                        menuReads++;
                        return {
                            current: null,
                            canRemove: false,
                            projects: [{ id: "g-p-next", title: "Project" }],
                        };
                    }
                    assert.equal(command.action, "change");
                    const { change } = command;
                    changes.push(change);
                    switch (change.kind) {
                        case "rename":
                            row = { ...row, title: change.title };
                            break;
                        case "project":
                            row = { ...row, projectId: change.projectId };
                            break;
                        case "archive":
                            row = { ...row, archived: change.archived };
                            break;
                    }
                    return { status: "confirmed", row };
                },
            });
            const board = createCloudBoard(desktop, {
                owner: () => (enabled ? owner : undefined),
                load: async () => ({}),
                async save() {},
            });
            const request = withCloudBoard(
                board,
                {} as BoardService,
                async () => assert.fail(),
                "board",
            );
            const confirmation = async () => {
                const { sessions, archivedSessions } = await board.snapshot(base, true, true);
                const card = (kind === "restore" ? archivedSessions : sessions)[0];
                assert(card);
                return { ...operation.input, ...sessionRevision(card) };
            };
            const previous = await confirmation();
            enabled = false;
            assert.equal(board.generation(), undefined);
            enabled = true;
            const current = await confirmation();
            assert.equal(previous.id, current.id);
            assert.notEqual(previous.sectionVersion, current.sectionVersion);
            await assert.rejects(request(operation.path, previous), /操作确认已失效/);
            await assert.rejects(
                request(operation.path, { id: current.id, ...operation.input }),
                /操作确认已失效/,
            );
            assert.equal(changes.length, 0);
            if (kind === "project") {
                await assert.rejects(
                    request("/api/cloud-project-targets", previous),
                    /操作确认已失效/,
                );
                assert.equal(menuReads, 0);
                await request("/api/cloud-project-targets", current);
                assert.equal(menuReads, 1);
            }
            await request(operation.path, current);
            assert.equal(changes.length, 1);
            assert.equal(changes[0]?.kind, kind === "restore" ? "archive" : kind);
        });
    }
}

for (const origin of [null, "tpp"] as const) {
    for (const operation of ["note", "priority"] as const) {
        for (const { reason, update, error } of inaccessibleCloudRows) {
            test(`${origin === null ? "Chat" : "Work"} ${operation} rejects a stale card after ${reason}`, async () => {
                const owner = {
                    accountId: "workspace",
                    userId: "user",
                    accountScope: "a".repeat(64),
                };
                const listed = cloudConversation({
                    id: "00000000-0000-4000-8000-000000000098",
                    conversation_origin: origin,
                    title: "Original",
                    is_archived: false,
                });
                let saved = 0;
                const desktop = createDesktopConnection({
                    bootstrap: () => null,
                    async send() {},
                    async sidebar(command) {
                        if (command.kind === "context") return { ...owner, sections: [] };
                        assert.equal(command.kind, "cloud");
                        if (command.action === "history")
                            return { rows: [listed], nextOffset: null };
                        if (command.action === "directory")
                            return {
                                conversations: [listed],
                                projects: [],
                                issues: [],
                                conflicts: [],
                            };
                        assert.equal(command.action, "read");
                        return { ...listed, ...update };
                    },
                });
                const board = createCloudBoard(
                    desktop,
                    {
                        owner: () => owner,
                        load: async () => ({}),
                        async save() {
                            saved++;
                        },
                    },
                    () => 1000000,
                );
                const base = {
                    accountScope: owner.accountScope,
                    states: {},
                    sessions: [] as BoardSession[],
                    archivedSessions: [] as BoardSession[],
                    recoveringSessions: [] as RecoveringSession[],
                };
                const [card] = (await board.snapshot(base, true)).sessions;
                assert(card?.priorityRevision && !card.readOnly);
                const write =
                    operation === "note"
                        ? board.edit(base, {
                              ...sessionRevision(card),
                              intent: "save-note",
                              note: "Stale",
                          })
                        : board.priority(card.id, {
                              ...card.priorityRevision,
                              kind: "cloud",
                              accountScope: owner.accountScope,
                              value: "high",
                          });
                await assert.rejects(write, error);
                assert.equal(saved, 0);
                const after = await board.snapshot(base, false);
                assert.deepEqual(after.sessions, []);
                if (reason === "archive") assert.equal(after.archivedSessions[0]?.id, card.id);
                else assert.equal(after.recoveringSessions[0]?.id, card.id);
            });
        }
    }
}

test("a newer cloud observation retires held placement, note and priority reads before commit", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const idle = completedCloudRow(
        cloudConversation({
            id: "00000000-0000-4000-8000-00000000009a",
            is_archived: false,
        }),
    );
    let row = idle;
    let reads = 0;
    let readStarted!: () => void;
    let release!: (value: CloudConversation) => void;
    const started = new Promise<void>((resolve) => {
        readStarted = resolve;
    });
    const read = new Promise<CloudConversation>((resolve) => {
        release = resolve;
    });
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            if (command.kind === "context") return { ...owner, sections: [] };
            assert.equal(command.kind, "cloud");
            if (command.action === "history") return { rows: [], nextOffset: null };
            if (command.action === "directory")
                return { conversations: [row], projects: [], issues: [], conflicts: [] };
            assert.equal(command.action, "read");
            if (++reads === 3) readStarted();
            return read;
        },
    });
    let saved = 0;
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => ({}),
        async save() {
            saved++;
        },
    });
    const base = {
        accountScope: owner.accountScope,
        states: { deferred: "Deferred" },
        sessions: [] as BoardSession[],
    };
    const [card] = (await board.snapshot(base, true)).sessions;
    assert(card?.priorityRevision);
    const revision = sessionRevision(card);
    const writes = [
        board.edit(base, { ...revision, intent: "defer" }),
        board.edit(base, { ...revision, intent: "save-note", note: "Stale" }),
        board.priority(card.id, {
            ...card.priorityRevision,
            accountScope: owner.accountScope,
            kind: "cloud",
            value: "high",
        }),
    ];
    const rejected = Promise.all(writes.map((write) => assert.rejects(write, /核对期间已变更/)));
    await started;
    row = { ...idle, activity: null, running: true };
    try {
        await board.snapshot(base, true);
    } finally {
        release(idle);
    }
    await rejected;
    assert.equal(saved, 0);
});

test("Chat and Work keep their observed phase on note edits and remain archivable after manual placement", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const conversations = [null, "tpp"].map((origin, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000009${index}`,
            conversation_origin: origin,
            is_archived: false,
        }),
    );
    let rows = conversations;
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            if (command.kind === "context") return { ...owner, sections: [] };
            assert.equal(command.kind, "cloud");
            if (command.action === "history") return { rows, nextOffset: null };
            if (command.action === "read") {
                const exact = rows.find(({ id }) => id === command.id);
                return exact && !exact.running && !exact.activity
                    ? completedCloudRow(exact)
                    : exact;
            }
            assert.equal(command.action, "directory");
            return { conversations: rows, projects: [], issues: [], conflicts: [] };
        },
    });
    const prior: CardRecord = {
        legacyPlacement: "review",
        manual: false,
        reason: "Current reply was observed",
        phaseKey: "confirmed-phase",
        selectedAt: 10,
        note: "",
        inputVersion: 3,
        version: 4,
    };
    const records: Record<string, CardRecord> = Object.fromEntries(
        conversations.map(({ id }) => [JSON.stringify(["chatgpt", owner.accountScope, id]), prior]),
    );
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => records,
        async save({ id, record }) {
            records[id] = record;
        },
    });
    const base = {
        accountScope: owner.accountScope,
        states: { review: "Review", in_progress: "Running", deferred: "Deferred" },
        sessions: [] as BoardSession[],
    };
    const { sessions } = await board.snapshot(base, true);
    assert.equal(sessions.length, 2);
    for (const card of sessions) {
        const edit = { ...sessionRevision(card), intent: "save-note", note: "Next step" };
        const { session } = await board.edit(base, edit);
        assert.deepEqual(records[card.id], { ...prior, version: 5, note: "Next step" });
        assert.equal(session.reason, prior.reason);
        await assert.rejects(
            board.edit(base, { ...sessionRevision(session), state: "in_progress" }),
            /操作意图/,
        );
        const moved = await board.edit(base, {
            ...sessionRevision(session),
            intent: "defer",
            note: session.note,
        });
        assert.equal(moved.session.manual, true);
        assert.equal(moved.session.state, "deferred");
        assert.equal(moved.session.note, "Next step");
    }
    const placed = await board.snapshot(base, false, true);
    assert.deepEqual(
        placed.sessions.map(({ cloudSource, state, canArchive }) => [
            cloudSource,
            state,
            canArchive,
        ]),
        [
            ["chat", "deferred", true],
            ["work", "deferred", true],
        ],
    );
    const activeTurn = "00000000-0000-4000-8000-000000000099";
    rows = conversations.map((row) =>
        row.origin === null
            ? { ...row, running: true }
            : {
                  ...row,
                  activity: {
                      turnId: activeTurn,
                      phase: {
                          key: "running",
                          turnId: activeTurn,
                          state: "in_progress",
                          at: 20,
                          terminal: false,
                          reason: "",
                      },
                      replyAt: null,
                  },
              },
    );
    const executing = await board.snapshot(base, true, true);
    assert.deepEqual(
        executing.sessions.map(({ cloudSource, state, canArchive }) => [
            cloudSource,
            state,
            canArchive,
        ]),
        [
            ["chat", "deferred", false],
            ["work", "deferred", false],
        ],
    );
    for (const card of executing.sessions) {
        await assert.rejects(
            board.edit(base, { ...sessionRevision(card), intent: "defer" }),
            /执行尚未结束/,
        );
    }
});

test("saved Chat and Work accept placement and priority before the catalogue loads", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const conversations = [null, "tpp"].map((origin, index) =>
        cloudConversation({
            id: `00000000-0000-4000-8000-00000000015${index}`,
            is_archived: false,
            conversation_origin: origin,
        }),
    );
    const [chat, work] = conversations;
    assert(chat && work);
    const exactReads: string[] = [];
    let finishDirectory!: (value: CloudDirectory) => void;
    const directory = new Promise<CloudDirectory>((resolve) => {
        finishDirectory = resolve;
    });
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            if (command.kind === "context") return { ...owner, sections: [] };
            assert.equal(command.kind, "cloud");
            if (command.action === "history") return { rows: [], nextOffset: null };
            if (command.action === "directory") return directory;
            assert.equal(command.action, "read");
            exactReads.push(command.id);
            const exact = conversations.find(({ id }) => id === command.id);
            return exact && completedCloudRow(exact);
        },
    });
    const records: Record<string, CardRecord> = Object.fromEntries(
        conversations.map(({ id }) => [
            JSON.stringify(["chatgpt", owner.accountScope, id]),
            { note: "Keep", priority: "medium", version: 1, inputVersion: 0 },
        ]),
    );
    const board = createCloudBoard(desktop, {
        owner: () => owner,
        load: async () => records,
        async save(update) {
            assert.equal(update.account, owner.accountScope);
            assert.equal(update.expected, records[update.id]?.version);
            records[update.id] = update.record;
        },
        catalogueCache: {
            async load() {
                return { checkedAt: 500, conversations, projects: [] };
            },
            async save() {},
        },
    });
    const base = {
        accountScope: owner.accountScope,
        states: { review: "Review", deferred: "Deferred" },
        sessions: [] as BoardSession[],
    };
    try {
        await board.snapshot(base, false);
        const waiting = await board.snapshot(base, false, true);
        assert("cloudLoading" in waiting && waiting.cloudLoading);
        const [savedChat, savedWork] = waiting.sessions;
        assert(savedChat && !savedChat.readOnly && savedChat.canDefer);
        assert(savedWork && !savedWork.readOnly && savedWork.priorityRevision);
        assert.deepEqual(exactReads, []);
        const placed = await board.edit(base, { ...sessionRevision(savedChat), intent: "defer" });
        assert.equal(placed.session.state, "deferred");
        assert.equal(placed.session.note, "Keep");
        assert.equal(placed.session.priority, "medium");
        assert.deepEqual(
            await board.priority(savedWork.id, {
                ...savedWork.priorityRevision,
                kind: "cloud",
                value: "high",
                accountScope: owner.accountScope,
            }),
            { ok: true },
        );
        assert.deepEqual(exactReads, [chat.id, work.id]);
        const placedWork = (await board.snapshot(base, false)).sessions.find(
            ({ id }) => id === savedWork.id,
        );
        assert.equal(placedWork?.state, null);
        assert.equal(placedWork.note, "Keep");
        assert.equal(placedWork.priority, "high");
    } finally {
        finishDirectory({ conversations, projects: [], issues: [], conflicts: [] });
    }
    const merged = await board.snapshot(base, true);
    const retired = merged.sessions.find(({ threadId }) => threadId === chat.id);
    assert.equal(retired?.state, "deferred");
    assert.equal(merged.sessions.find(({ threadId }) => threadId === work.id)?.priority, "high");
    assert(retired);
    board.invalidate();
    assert.equal((await board.snapshot(base, true)).sessions[0]?.version, retired.version);
    await assert.rejects(
        board.edit(base, { ...sessionRevision(retired), intent: "save-note", note: "stale" }),
        /会话已更新/,
    );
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
        true,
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
    let clock = 1000000;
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
            assert.equal(command.observe, true);
            return after.find(({ id }) => id === command.id);
        },
    });
    const records = Object.fromEntries(
        before.map((row) => [
            JSON.stringify(["chatgpt", owner.accountScope, row.id]),
            {
                note: row.archived ? "Work note" : "Chat note",
                legacyPlacement: "review",
                version: 2,
                inputVersion: 0,
            },
        ]),
    );
    const board = createCloudBoard(
        desktop,
        {
            owner: () => owner,
            load: async () => records as Record<string, CardRecord>,
            async save() {
                assert.fail("archive detection rewrote a board record");
            },
        },
        () => clock,
    );
    const base = {
        accountScope: owner.accountScope,
        states: { review: "Review" },
        sessions: [] as BoardSession[],
        archivedSessions: [] as BoardSession[],
    };
    const initial = await board.snapshot(base, true, true);
    assert.equal(initial.sessions[0]?.cloudSource, "chat");
    await new Promise<void>((resolve) => setImmediate(resolve));
    clock += 8000;
    await board.snapshot(base, false, true);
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
    const initial = await board.snapshot(base, true, true);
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
        const initial = await board.snapshot(base, true);
        const card = [...initial.sessions, ...initial.archivedSessions][0];
        assert(card);
        const result = board.changeConversation(card, change, "fixture");
        if (change.kind === "rename") {
            await assert.rejects(result, /App receipt connection closed/);
            const pending = (await board.snapshot(base, false)).sessions[0];
            assert.equal(pending?.title, change.title);
            assert.equal(pending?.confirmedCloudTitle, before.title);
            assert.equal(pending?.archivePending, undefined);
        } else assert.deepEqual(await result, { status: "pending" });
        assert.equal(routeProtected, false);
        assert(journal);
        if (archiving) {
            assert(card.priorityRevision);
            await assert.rejects(board.open(card.id), /归档待核对/);
            await assert.rejects(
                board.edit(base, { ...sessionRevision(card), intent: "save-note", note: "Stale" }),
                /归档待核对/,
            );
            await assert.rejects(
                board.priority(card.id, {
                    ...card.priorityRevision,
                    accountScope: owner.accountScope,
                    kind: "cloud",
                    value: "high",
                }),
                /归档待核对/,
            );
        }
        assert.deepEqual(await board.changeConversation(card, change, "fixture"), {
            status: "pending",
        });
        const conflicting =
            change.kind === "rename"
                ? { ...change, title: "Other" }
                : { ...change, archived: !change.archived };
        assert.deepEqual(await board.changeConversation(card, conflicting, "fixture"), {
            status: "rejected",
            message: "此会话正在处理另一项操作，请稍后重试",
        });
        await board.snapshot(base, false, true);
        await new Promise<void>((resolve) => setImmediate(resolve));
        const current = await board.snapshot(base, false, true);
        const settled = (after.archived ? current.archivedSessions : current.sessions)[0];
        assert.equal(settled?.title, after.title);
        assert.equal(settled?.confirmedCloudTitle, undefined);
        assert.equal(settled?.canRename, !after.archived);
        assert.equal(settled?.canRestore, after.archived);
        assert.equal(settled?.archivePending, undefined);
        assert.equal(journal, undefined);
        assert.equal(writes, 1);
    });
}
