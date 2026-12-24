import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import type { ArchiveImpact } from "../extensions/desktop/archive-operation.js";
import type { HostId, ThreadId } from "../extensions/desktop/identity.js";
import { archiveWindowIssue } from "../i18n/wire/archiveWindow.js";
import { type UndoReceipts, windowArchive } from "./window-archive.js";

const owner = { accountId: "a", userId: "u" };
const target = {
    ...owner,
    hostId: "remote-ssh:fixture" as HostId,
    threadId: crypto.randomUUID() as ThreadId,
};
const task = {
    kind: "heartbeat",
    id: "original",
    name: "Scheduled sample",
    status: "ACTIVE",
    targetThreadId: target.threadId,
    remoteHost: { id: target.hostId },
};
function fixture(
    currentRenderer = false,
    receipts?: UndoReceipts,
    countedSchedules = false,
    subject = target,
    scoped = currentRenderer,
) {
    const state = {
        live: true,
        user: "u",
        status: "notLoaded",
        fallback: "idle",
        turn: "first",
        confirm: false,
        tasks: [] as unknown[],
        query: {} as object,
        activity: "idle",
        synced: () => Promise.resolve(),
        reads: 0,
        refresh: () => {},
        dialogs: [] as object[],
        writes: [] as object[],
        feedback: [] as object[],
        undo: (): void => assert.fail("archive not registered"),
        redo: (): void => assert.fail("archive not registered"),
    };
    const abort = new AbortController();
    let dispose = () => {};
    const modules = {
        SPnB: { chatGptAuthenticatedAccountId$: "account", chatGptAuthenticatedUserId$: "user" },
        Biv6: { M5: "view", ok: "summary" },
        qKlE: { Pu: "query", qd: "task" },
        meUz: { Qj8: (item: typeof task) => item.kind === "heartbeat", JXB: (id: string) => id },
        nu0B: { P: {} },
        X6Vn: {
            O0: "open",
            qf(
                _scope: unknown,
                modal: unknown,
                props: {
                    isRunning: boolean;
                    heartbeatAutomationName: string | null;
                    heartbeatAutomationCount?: number;
                    onConfirm(): void;
                    onOpenChange(open: boolean): void;
                },
                options: { onDispose(): void },
            ) {
                assert.equal(modal, modules.nu0B.P);
                dispose = options.onDispose;
                state.dialogs.push({
                    running: props.isRunning,
                    name: props.heartbeatAutomationName,
                    ...(props.heartbeatAutomationCount !== undefined && {
                        count: props.heartbeatAutomationCount,
                    }),
                });
                if (state.confirm) props.onConfirm();
                else props.onOpenChange(false);
            },
            Oo() {
                dispose();
            },
        },
        PupU: {
            async Q(
                _scope: unknown,
                {
                    onFeedback,
                    onUndoSuccess,
                    onRedoStart,
                    ...options
                }: {
                    onFeedback: (history: unknown) => void;
                    onUndoSuccess(): void;
                    onRedoStart(): void;
                },
            ) {
                state.writes.push(options);
                state.undo = onUndoSuccess;
                state.redo = onRedoStart;
                onFeedback("history");
                await state.synced();
            },
        },
        H4Rl: {
            W(_scope: unknown, history: unknown, options: object) {
                assert.equal(history, "history");
                state.feedback.push(options);
            },
        },
    };
    const scope = {
        get(atom: unknown, key?: unknown) {
            if (atom === "account") return owner.accountId;
            if (atom === "user") return state.user;
            if (atom === "open" || atom === "task") return null;
            if (atom === "query")
                return {
                    status: "success",
                    data: { items: [], fetchedFor: owner },
                    async refetch() {
                        state.reads++;
                        state.refresh();
                        return {
                            status: "success",
                            data: { items: state.tasks, fetchedFor: owner },
                            ...state.query,
                        };
                    },
                };
            assert.deepEqual(key, { hostId: subject.hostId, threadId: subject.threadId });
            if (atom === "activity") return { status: state.activity };
            if (atom === "view") return { threadRuntimeStatus: { type: state.status } };
            assert.equal(atom, "summary");
            const summary = { threadRuntimeStatus: { type: state.fallback } };
            return { ...(currentRenderer ? { summary } : summary), latestTurnId: state.turn };
        },
    };
    const current = {
        ...modules,
        Biv6: { Bt: "view", hO: "summary" },
        qKlE: { P: "query" },
        nxKn: { y: "activity" },
        Y0tG: { F$: modules.meUz.Qj8, uL: modules.meUz.JXB },
        X6Vn: { v: "open", q: modules.X6Vn.qf, O: modules.X6Vn.Oo },
        ay73: { _: () => true },
        Dgwo: {
            V: () => ({
                unarchiveConversation(id: string, opts: object) {
                    state.writes.push({ id, ...opts });
                },
            }),
        },
    };
    const table: Record<string, unknown> = currentRenderer ? current : modules;
    const load = ((key: string) => table[key]) as Parameters<typeof windowArchive>[0];
    const run = (operation: Parameters<typeof windowArchive>[2], invoke = windowArchive) =>
        invoke(
            load,
            scope,
            operation,
            () => state.live,
            abort.signal,
            currentRenderer,
            receipts,
            countedSchedules ? "counted" : scoped ? "scoped" : "legacy",
        );
    const prepare = (interactive = true) =>
        run({ ...subject, action: "prepare", interactive, active: false });
    const archive = (approved: ArchiveImpact) =>
        run({ ...subject, action: "archive", approved, active: false, sideChat: true });
    return {
        state,
        prepare,
        archive,
        run,
        abort,
        restore: () => run({ ...subject, action: "restore" }),
    };
}

for (const running of [false, true])
    test(`scheduled native archive with running=${running} requires confirmation and rechecks the original task on its SSH host`, async () => {
        const { state, prepare, archive } = fixture();
        state.tasks = [task];
        if (running) state.fallback = "active";
        assert.equal((await prepare(false)).status, "rejected");
        assert.deepEqual(state.dialogs, []);
        assert.equal((await prepare()).status, "rejected");
        assert.deepEqual(state.dialogs, [{ running, name: task.name }]);
        state.confirm = true;
        const approved = await prepare();
        assert(approved.status === "approved");
        state.refresh = () => {
            state.tasks = [{ ...task, id: "replaced" }];
        };
        assert.equal((await archive(approved.impact)).status, "rejected");
        assert.equal(state.reads, 4);
        assert.deepEqual(state.writes, []);
        state.refresh = () => {};
        const next = await prepare();
        assert(next.status === "approved");
        assert.equal((await archive(next.impact)).status, "done");
        assert.deepEqual(state.writes, [
            {
                hostId: target.hostId,
                conversationId: target.threadId,
                archiveSource: "sidebar_context_menu",
            },
        ]);
        assert.deepEqual(state.feedback, [{ conversationId: target.threadId, isSideChat: true }]);
    });

test("direct native archive rechecks active work, turn, schedule, account and connection after refresh", async () => {
    const { state, prepare, archive } = fixture();
    const approved = await prepare(false);
    assert(approved.status === "approved");
    assert.deepEqual(state.dialogs, []);
    const initial = { ...state };
    for (const delta of [
        { turn: "second" },
        { tasks: [task] },
        { status: "active" },
        { user: "other" },
        { live: false },
    ]) {
        Object.assign(state, initial, { refresh: () => Object.assign(state, delta) });
        assert.equal((await archive(approved.impact)).status, "rejected");
    }
    assert.deepEqual(state.writes, []);
});

test("a fresh heartbeat must block a noninteractive archive while the derived sidebar lookup still returns null", async () => {
    const { state, prepare } = fixture();
    for (const ignored of [
        { ...task, status: "PAUSED" },
        { ...task, kind: "cron" },
        { ...task, targetThreadId: crypto.randomUUID() as ThreadId },
    ]) {
        state.tasks = [ignored];
        assert.equal((await prepare(false)).status, "approved");
    }
    state.tasks = [task];
    assert.equal((await prepare(false)).status, "rejected");
    assert.deepEqual(state.writes, []);
});

test("the current native list row nests runtime status but keeps the turn on the row", async () => {
    const { state, prepare, archive, restore } = fixture(true);
    state.fallback = "active";
    state.tasks = [task];
    assert.equal((await prepare(false)).status, "rejected");
    assert.equal((await prepare()).status, "rejected");
    assert.deepEqual(state.dialogs, [{ running: true, name: task.name }]);
    assert.deepEqual(state.writes, []);
    state.confirm = true;
    const approved = await prepare();
    assert(approved.status === "approved");
    assert.equal(approved.impact.turn, state.turn);
    state.tasks = [];
    assert.equal((await archive(approved.impact)).status, "rejected");
    state.tasks = [task];
    assert.equal((await archive(approved.impact)).status, "done");
    assert.equal((await restore()).status, "done");
    assert.deepEqual(state.writes[1], { id: target.threadId, useAppServerPins: true });
});

for (const current of [false, true])
    test(`native Undo evidence belongs to the acknowledged archive and live binding (current=${current})`, async (context) => {
        context.mock.timers.enable({ apis: ["setTimeout"] });
        const receipts: UndoReceipts = new Map();
        const { state, prepare, archive, run, abort } = fixture(current, receipts);
        const approved = await prepare();
        assert(approved.status === "approved");
        async function capture() {
            const reply = await archive(approvedImpact);
            assert(reply.status === "done" && reply.undoToken);
            return { ...target, action: "read-undo" as const, undoToken: reply.undoToken };
        }
        const approvedImpact = approved.impact;
        const initial = await capture();
        const stale = state.undo;
        const second = await capture();
        stale();
        assert.equal((await run(initial)).status, "undone");
        assert.equal(
            (await run({ ...initial, threadId: crypto.randomUUID() as ThreadId })).status,
            "pending",
        );
        assert.equal((await fixture(current, receipts).run(initial)).status, "pending");
        assert.equal((await run({ ...initial, userId: "other" })).status, "rejected");
        const pending = run(second);
        state.redo();
        assert.equal((await pending).status, "pending");
        const third = await capture();
        const checking = run(third);
        state.undo();
        assert.equal((await checking).status, "undone");
        state.redo();
        assert.equal((await run(third)).status, "pending");
        const fourth = await capture();
        const expired = run(fourth);
        context.mock.timers.tick(15_000);
        assert.equal((await expired).status, "pending");
        assert.equal(receipts.size, 0);
        const fifth = await capture();
        const abandoned = run(fifth);
        abort.abort();
        state.undo();
        assert.equal((await abandoned).status, "rejected");
        assert.equal(state.writes.length, 5);
    });

for (const [current, counted] of [
    [false, false],
    [true, false],
    [true, true],
] as const)
    test(`Fedora archive checks the schedule owner and host (current=${current}, counted=${counted})`, async () => {
        const local = { ...target, hostId: "local" as HostId };
        const localTask = { ...task, remoteHost: null };
        for (const [subject, match, differentHost] of [
            [target, task, localTask],
            [local, localTask, task],
        ] as const) {
            const { state, prepare, archive } = fixture(current, undefined, counted, subject, true);
            state.tasks = [
                differentHost,
                { ...match, status: "DELETED" },
                { ...match, kind: "cron" },
                { ...match, targetThreadId: crypto.randomUUID() },
            ];
            const noTask = await prepare(false);
            assert(noTask.status === "approved");
            assert.deepEqual(noTask.impact.tasks, []);
            state.query = { data: { items: [] } };
            assert.equal((await prepare(false)).status, "rejected");
            assert.equal((await archive(noTask.impact)).status, "rejected");
            state.query = {};
            state.tasks.push({ ...match, status: "PAUSED" });
            assert.equal((await archive(noTask.impact)).status, "rejected");
            assert.equal((await prepare(false)).status, "rejected");
            state.confirm = true;
            const approved = await prepare();
            assert(approved.status === "approved");
            assert.deepEqual(state.dialogs, [
                { running: false, name: task.name, ...(counted && { count: 1 }) },
            ]);
            assert.deepEqual(approved.impact.tasks, [
                { id: task.id, name: task.name, status: "PAUSED" },
            ]);
            state.tasks = [match];
            assert.equal((await archive(approved.impact)).status, "rejected");
            assert.deepEqual(state.writes, []);
        }
    });

test("counted native archive checks the whole set, independent of list order", async () => {
    const other = { ...task, id: "other", name: "Other", status: "PAUSED" };
    const old = fixture(true);
    old.state.tasks = [task, other];
    const unsupported = await old.prepare();
    assert(unsupported.status === "rejected");
    assert.equal(unsupported.message, archiveWindowIssue.unavailable);
    assert.deepEqual(old.state.dialogs, []);
    const { state, prepare, archive } = fixture(true, undefined, true);
    state.tasks = [task, other];
    assert.equal((await prepare(false)).status, "rejected");
    assert.equal((await prepare()).status, "rejected");
    assert.deepEqual(state.dialogs, [{ running: false, name: null, count: 2 }]);
    state.confirm = true;
    const approved = await prepare();
    assert(approved.status === "approved");
    assert.equal(approved.impact.tasks.length, 2);
    for (const tasks of [
        [task],
        [task, { ...other, id: "replacement" }],
        [task, { ...other, name: "Changed" }],
        [task, { ...other, status: "ACTIVE" }],
        [task, { ...other, remoteHost: null }],
    ]) {
        state.tasks = tasks;
        assert.equal((await archive(approved.impact)).status, "rejected");
    }
    assert.deepEqual(state.writes, []);
    state.tasks = [other, task];
    assert.equal((await archive(approved.impact)).status, "done");
    assert.equal(state.writes.length, 1);
});

test("a loading native row requires confirmation even when the runtime is idle", async () => {
    const { state, prepare, archive } = fixture(true, undefined, true);
    const before = await prepare();
    assert(before.status === "approved");
    state.activity = "loading";
    assert.equal((await archive(before.impact)).status, "rejected");
    assert.equal((await prepare(false)).status, "rejected");
    assert.equal((await prepare()).status, "rejected");
    assert.deepEqual(state.dialogs, [{ running: true, name: null, count: 0 }]);
    assert.deepEqual(state.writes, []);
});

test("unverifiable current tasks require the official menu before confirmation or dispatch", async () => {
    const { state, prepare, archive } = fixture(true, undefined, true);
    const before = await prepare();
    assert(before.status === "approved");
    state.confirm = true;
    for (const query of [
        { status: "error" },
        { isError: true },
        { data: { items: [] } },
        { data: { items: [], fetchedFor: { ...owner, userId: "other" } } },
        ...[
            {},
            { ...task, id: true },
            { ...task, status: "OTHER" },
            { ...task, remoteHost: {} },
            task,
        ].map((item) => ({ data: { items: [item, task], fetchedFor: owner } })),
    ]) {
        state.query = query;
        for (const result of [await prepare(), await archive(before.impact)]) {
            assert(result.status === "rejected");
            assert.equal(result.message, archiveWindowIssue.unavailable);
        }
    }
    assert.deepEqual(state.dialogs, []);
    assert.deepEqual(state.writes, []);
});

test("native archive waits for sync and retains an early Undo only for an acknowledged write", async (context) => {
    context.mock.timers.enable({ apis: ["setTimeout"] });
    const receipts: UndoReceipts = new Map();
    const { state, prepare, archive, run } = fixture(true, receipts, true);
    const approved = await prepare();
    assert(approved.status === "approved");
    let finish!: () => void;
    state.synced = () =>
        new Promise<void>((resolve) => {
            finish = resolve;
        });
    const pending = archive(approved.impact);
    await new Promise<void>((resolve) => setImmediate(resolve));
    state.undo();
    assert.equal(receipts.size, 0);
    finish();
    const reply = await pending;
    assert(reply.status === "done" && reply.undoToken);
    assert.equal(
        (await run({ ...target, action: "read-undo", undoToken: reply.undoToken })).status,
        "undone",
    );
    state.synced = async () => {
        throw new Error("sync lost");
    };
    assert.equal((await archive(approved.impact)).status, "rejected");
    assert.equal(state.writes.length, 2);
    assert.equal(receipts.size, 1);
});

test("a native rejection for a child writer releases the parent without issuing Undo", async () => {
    const receipts: UndoReceipts = new Map();
    const { state, prepare, archive } = fixture(true, receipts, true);
    const approved = await prepare();
    assert(approved.status === "approved");
    const message = `thread ${crypto.randomUUID()} already has an active writer`;
    for (const error of [
        new Error(message),
        { message },
        { code: -32600 },
        new Error("native archive failed"),
    ]) {
        state.synced = async () => {
            throw error;
        };
        const reply = await archive(approved.impact);
        assert(reply.status === "rejected");
        assert.equal(reply.message, archiveWindowIssue.failed);
    }
    assert.equal(receipts.size, 0);
});

test("a stale native rejection cannot resolve the archive after disconnection", async () => {
    const { state, prepare, archive } = fixture(true);
    const approved = await prepare();
    assert(approved.status === "approved");
    state.synced = async () => {
        state.live = false;
        throw { code: -32600 };
    };
    assert.equal((await archive(approved.impact)).status, "pending");
});

for (const detail of ["directory unavailable", "目录不可用"]) {
    test(`untrusted renderer error text does not select archive guidance: ${detail}`, async () => {
        const { state, prepare } = fixture();
        state.refresh = () => {
            throw new Error(detail);
        };
        const denied = await prepare();
        assert.equal(denied.status, "rejected");
        assert.equal(denied.message, archiveWindowIssue.unavailable);
        assert.deepEqual(state.writes, []);
    });
}

test("serialized archive authorization has no translation or module dependencies", async () => {
    const isolated = runInNewContext(`(${windowArchive.toString()})`) as typeof windowArchive;
    const { state, run } = fixture();
    state.live = false;
    const reply = await run({ ...target, action: "restore" }, isolated);
    assert.equal(reply.status, "rejected");
    assert.equal(reply.message, archiveWindowIssue.connection);
});
