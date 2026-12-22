import assert from "node:assert/strict";
import { test } from "node:test";
import { type CloudDirectory, cloudConversation } from "../../../extensions/cloud-directory.js";
import type { CloudChange } from "../../../extensions/desktop/cloud-mutation.js";
import { createDesktopConnection } from "../../../extensions/desktop/connection.js";
import { isThreadId } from "../../../extensions/desktop/identity.js";
import type { CardRecord } from "../../../extensions/records.js";
import type { BoardService } from "../../../extensions/service.js";
import { type BoardSession, sessionRevision } from "../../../ui/session.js";
import type { CloudConfirmation } from "../cloud-confirmation.js";
import { createTaskSidebarBoard } from "../task-sidebar.js";
import type { PendingCloudWrite } from "./cloud-write-journal.js";
import { createCloudBoard, withCloudBoard } from "./ports/window.js";

function deferredCatalog(beforeLoad?: () => Promise<void> | undefined) {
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
            assert.equal(command.action, "client-directory");
            reads++;
            return { ...(await directory), coverage: "local" };
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => (enabled ? owner : undefined),
        load: async () => {
            await beforeLoad?.();
            return {};
        },
        async save() {},
    });
    const conversations = [
        { is_archived: false, conversation_origin: "tpp" },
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
            ["codex", "work", "work"],
        );
        assert("cloudLoading" in settled && !settled.cloudLoading);
        assert.equal(reads(), 1);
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
            if (command.action === "client-directory")
                return calls.length === 1
                    ? {
                          coverage: "local",
                          conversations: [before],
                          projects: [],
                          issues: [],
                          conflicts: [],
                      }
                    : { ...(await directory), coverage: "local" };
            assert.fail("peer confirmations must not call App history or request a point read");
        },
    });
    const board = createCloudBoard(desktop, {
        owner: () => (enabled ? owner : undefined),
        load: async () => ({
            [key]: {
                cloudOrigin: "tpp",
                note: "Keep",
                legacyPlacement: "review",
                version: 1,
                inputVersion: 0,
            },
        }),
        async save() {},
        async readConfirmation(scope, revision) {
            assert.equal(scope, accountScope);
            if (revision === 2 || revision === 5) return { ...(await late), revision };
            return { revision, row: revision === 1 ? archived : restored };
        },
    });
    await board.snapshot(base, true);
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
    assert.deepEqual(calls, ["client-directory", "client-directory"]);
    const disable = board.receiveConfirmation(5);
    enabled = false;
    await disable;
    assert.deepEqual(await board.snapshot(base, false), base);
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
        assert.deepEqual(rendered.at(-1), ["Updated native", "work", "work"]);
    } finally {
        stop();
        resolve();
    }
});

test("active cloud cards copy the same private destination as the App", async () => {
    const owner = { accountId: "workspace", userId: "user", accountScope: "a".repeat(64) };
    const project = { id: "g-p-fixture", title: "Fixture project" };
    const conversations = [
        { origin: "tpp", projectId: project.id, archived: false },
        { origin: "tpp", projectId: null, archived: false },
        { origin: "tpp", projectId: null, archived: true },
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
            assert.equal(command.action, "client-directory");
            return {
                coverage: "local",
                conversations,
                projects: [project],
                issues: [],
                conflicts: [],
            };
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
            ["work", { url: "https://chatgpt.com/c/00000000-0000-4000-8000-000000000001" }],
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
            conversation_origin: "tpp",
        }),
    );
    const after = before.map((row) => ({ ...row, archived: !row.archived }));
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {},
        async sidebar(command) {
            assert.equal(command.kind, "cloud");
            assert.equal(command.action, "client-directory");
            return {
                coverage: "local",
                conversations: clock === 1000000 ? before : after,
                projects: [],
                issues: [],
                conflicts: [],
            };
        },
    });
    const records = Object.fromEntries(
        before.map((row) => [
            JSON.stringify(["chatgpt", owner.accountScope, row.id]),
            {
                cloudOrigin: row.origin,
                note: row.archived ? "Archived note" : "Active note",
                legacyPlacement: "review",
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
    const initial = await board.snapshot(base, true, true);
    assert.equal(initial.sessions[0]?.cloudSource, "work");
    assert.equal(initial.sessions[0]?.note, "Active note");
    assert.equal(initial.archivedSessions[0]?.note, "Archived note");
    await new Promise<void>((resolve) => setImmediate(resolve));
    clock += 8000;
    await board.observeInBackground();
    await new Promise<void>((resolve) => setImmediate(resolve));
    const current = await board.snapshot(base, false);
    assert.deepEqual(
        current.sessions.map(({ id, cloudSource, note, state }) => [id, cloudSource, note, state]),
        [[initial.archivedSessions[0]?.id, "work", "Archived note", "review"]],
    );
    assert.deepEqual(
        current.archivedSessions.map(({ id, cloudSource, note }) => [id, cloudSource, note]),
        [[initial.sessions[0]?.id, "work", "Active note"]],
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
            assert.equal(command.action, "client-directory");
            return {
                coverage: "local",
                conversations: [{ ...before, archived: !observed.length }],
                projects: [],
                issues: [],
                conflicts: [],
            };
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
    await board.observeInBackground();
    assert.deepEqual(observed, [
        [owner.accountScope, id, true],
        [owner.accountScope, id, false],
    ]);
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
            conversation_origin: "tpp",
            is_archived: archived,
        });
        const phase = {
            key: JSON.stringify([before.id, "review", ["message", "answer"]]),
            turnId: before.id,
            state: "review" as const,
            at: 20,
            terminal: true,
            reason: "done",
        };
        if (!archived) before.activity = { turnId: before.id, replyAt: 20, phase };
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
                if (command.action === "client-directory")
                    return {
                        coverage: "local",
                        conversations: [before],
                        projects: [],
                        issues: [],
                        conflicts: [],
                    };
                if (command.action === "change") {
                    assert.equal(routeProtected, archiving);
                    writes++;
                    journal = { id: command.id, change: command.change };
                    if (change.kind === "rename") throw new Error("App receipt connection closed");
                    return { status: "pending" };
                }
                assert.equal(command.action, "read");
                assert.equal(command.id, before.id);
                journal = undefined;
                return after;
            },
        });
        const board = createCloudBoard(desktop, {
            owner: () => owner,
            load: async () => ({
                [JSON.stringify(["chatgpt", owner.accountScope, before.id])]: {
                    cloudOrigin: "tpp",
                    note: "",
                    version: 1,
                    inputVersion: 1,
                    inputKey: phase.turnId,
                    phaseKey: phase.key,
                    execution: phase,
                },
            }),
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
        const request: CloudChange = archiving
            ? {
                  ...change,
                  ...(card.cloudArchiveTurn && { turn: card.cloudArchiveTurn }),
              }
            : change;
        const result = board.changeConversation(card, request, "fixture");
        if (change.kind === "rename") {
            await assert.rejects(result, /App receipt connection closed/);
            const pending = await board.snapshot(base, false);
            assert.equal(pending.sessions.length, 0);
        } else assert.deepEqual(await result, { status: "pending" });
        assert.equal(routeProtected, false);
        assert(journal);
        if (archiving) {
            assert(card.priorityRevision);
            await assert.rejects(board.open(card.id), /等待客户端|归档待核对/);
            await assert.rejects(
                board.edit(base, { ...sessionRevision(card), intent: "save-note", note: "Stale" }),
                /等待客户端|归档待核对/,
            );
            await assert.rejects(
                board.priority(card.id, {
                    ...card.priorityRevision,
                    accountScope: owner.accountScope,
                    kind: "cloud",
                    value: "high",
                }),
                /等待客户端|归档待核对/,
            );
        }
        if (!archived)
            await assert.rejects(board.changeConversation(card, request, "fixture"), /等待客户端/);
        await board.observeInBackground();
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

function pauseRead() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
        resolve = done;
    });
    return { resolve, promise };
}

async function blockedCloudRead() {
    const entered = pauseRead();
    const gate = pauseRead();
    let paused = false;
    const { board, base, owner, resolve } = deferredCatalog(() => {
        if (!paused) return;
        entered.resolve();
        return gate.promise;
    });
    resolve();
    await board.snapshot(base, true);
    const [local] = base.sessions;
    assert(local);
    const ssh = {
        ...local,
        id: "ssh",
        title: "SSH",
        hostId: "remote-ssh:fixture",
        accessId: "first",
    };
    const initial = {
        ...base,
        sessions: [local, ssh],
        archivedSessions: [{ ...ssh, id: "archived" }],
        recoveringSessions: [{ id: "recovery" }],
    };
    const current = { ...base, sessions: [local], archivedSessions: [], recoveringSessions: [] };
    const offline = { ...current, sessions: [], accountScope: "", offline: true };
    type Native = ReturnType<BoardService["snapshot"]>;
    const listeners = new Set<(snapshot: Native) => void>();
    let native = initial as unknown as Native;
    const service = {
        snapshot: () => native,
        desktopSnapshot: async () => native,
        cloudAccount: () => (native.accountScope === owner.accountScope ? owner : undefined),
        accountScope: () => native.accountScope || undefined,
        subscribe(listener: (value: Native) => void) {
            listeners.add(listener);
            listener(native);
            return () => listeners.delete(listener);
        },
        async refresh() {},
    } as unknown as BoardService;
    return {
        board,
        service,
        initial,
        current,
        offline,
        pause() {
            paused = true;
            return entered.promise;
        },
        release: gate.resolve,
        show(next: unknown) {
            native = next as Native;
            for (const listener of listeners) listener(native);
        },
    };
}

const turn = () => new Promise<void>((done) => setImmediate(done));

test("a native publication while hidden preserves only the same verified cloud visit", async (t) => {
    const hold = await blockedCloudRead();
    const reads = t.mock.method(hold.board, "snapshot");
    const sidebar = createTaskSidebarBoard(hold.service, hold.board);
    const renders: string[][] = [];
    let visible = true;
    const stop = sidebar.subscribe(
        (data) => renders.push(data.sessions.map((row) => row.cloudSource ?? row.id)),
        () => visible,
    );
    try {
        await turn();
        assert.deepEqual(renders.at(-1), ["native", "ssh", "work", "work"]);
        visible = false;
        const count = reads.mock.callCount();
        hold.show(hold.current);
        assert.equal(reads.mock.callCount(), count);
        hold.board.recordsChanged();
        await turn();
        assert.equal(reads.mock.callCount(), count + 1);
        assert.deepEqual(renders.at(-1), ["native", "work", "work"]);
        const last = renders.length;
        visible = true;
        const blocked = hold.pause();
        hold.show(hold.current);
        await blocked;
        assert.deepEqual(renders.slice(last), [["native", "work", "work"]]);
        visible = false;
        hold.board.clientDisconnected();
        assert.deepEqual(renders.at(-1), ["native"]);
        hold.release();
        await turn();
        assert.deepEqual(renders.at(-1), ["native"]);
        hold.show(hold.offline);
        assert.deepEqual(renders.at(-1), []);
    } finally {
        stop();
        hold.release();
    }
});

test("entering Enhancer projects an unchanged directory without waiting for an unrelated event", async () => {
    const hold = await blockedCloudRead();
    const sidebar = createTaskSidebarBoard(hold.service, hold.board);
    const renders: string[][] = [];
    let visible = false;
    const stop = sidebar.subscribe(
        (data) => renders.push(data.sessions.map((row) => row.cloudSource ?? row.id)),
        () => visible,
    );
    try {
        await turn();
        assert.deepEqual(renders, [["native", "ssh"]]);
        visible = true;
        await sidebar.activate();
        await turn();
        assert.deepEqual(renders.at(-1), ["native", "ssh", "work", "work"]);
        visible = false;
        hold.show(hold.offline);
        assert.deepEqual(renders.at(-1), []);
        hold.show(hold.current);
        assert.deepEqual(renders.at(-1), ["native"]);
        visible = true;
        await sidebar.activate();
        await turn();
        assert.deepEqual(renders.at(-1), ["native", "work", "work"]);
    } finally {
        stop();
    }
    const before = renders.length;
    await sidebar.activate();
    await turn();
    assert.equal(renders.length, before);
});

test("sidebar withdrawal is independent of a blocked cloud ledger and retains other visits", async () => {
    const hold = await blockedCloudRead();
    const sidebar = createTaskSidebarBoard(hold.service, hold.board);
    const renders: string[][] = [];
    const close = sidebar.subscribe(
        (data) => renders.push(data.sessions.map((row) => row.cloudSource ?? row.id)),
        () => true,
    );
    try {
        await turn();
        assert.deepEqual(renders.at(-1), ["native", "ssh", "work", "work"]);
        const pending = hold.pause();
        hold.show(hold.current);
        await pending;
        assert.deepEqual(renders.at(-1), ["native", "work", "work"]);
        hold.show(hold.offline);
        assert.deepEqual(renders.at(-1), []);
        hold.release();
        await turn();
        assert.deepEqual(renders.at(-1), []);
    } finally {
        close();
        hold.release();
    }
});

for (const action of ["desktop", "sidebar"] as const) {
    for (const reason of ["disconnect", "rotation", "account"] as const) {
        test(`${action} read cannot return stale native rows after ${reason} during a cloud read`, async () => {
            const hold = await blockedCloudRead();
            const ready = hold.pause();
            const request = withCloudBoard(hold.board, hold.service, async () => assert.fail());
            const pending =
                action === "desktop"
                    ? request("/api/sessions")
                    : createTaskSidebarBoard(hold.service, hold.board).refresh();
            await ready;
            const next =
                reason === "disconnect"
                    ? hold.current
                    : reason === "account"
                      ? hold.offline
                      : {
                            ...hold.current,
                            sessions: hold.initial.sessions.map((card) => ({
                                ...card,
                                accessId: "next",
                            })),
                        };
            hold.show(next);
            hold.release();
            const result = (await pending) as ReturnType<
                ReturnType<typeof createTaskSidebarBoard>["snapshot"]
            >;
            assert.deepEqual(
                result.sessions.filter((card) => !card.cloudSource),
                next.sessions,
            );
            assert.deepEqual(
                result.sessions.flatMap((card) => (card.cloudSource ? [card.cloudSource] : [])),
                reason === "account" ? [] : ["work", "work"],
            );
            assert.deepEqual(result.archivedSessions, []);
            assert.deepEqual(result.recoveringSessions, []);
            assert.equal(result.accountScope, next.accountScope);
        });
    }
}
