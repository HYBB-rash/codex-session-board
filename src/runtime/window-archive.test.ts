import assert from "node:assert/strict";
import { test } from "node:test";
import type { ArchiveImpact } from "../extensions/desktop/archive-operation.js";
import type { HostId, ThreadId } from "../extensions/desktop/identity.js";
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
};
function fixture(currentRenderer = false, receipts?: UndoReceipts) {
    const state = {
        live: true,
        user: "u",
        status: "notLoaded",
        fallback: "idle",
        turn: "first",
        confirm: false,
        task: null as typeof task | null,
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
            if (atom === "open") return false;
            if (atom === "task") return null;
            if (atom === "query")
                return {
                    status: "success",
                    data: { items: [], fetchedFor: owner },
                    async refetch() {
                        state.reads++;
                        state.refresh();
                        return {
                            status: "success",
                            data: { items: state.task ? [state.task] : [], fetchedFor: owner },
                        };
                    },
                };
            assert.deepEqual(key, { hostId: target.hostId, threadId: target.threadId });
            if (currentRenderer && atom === "summary")
                return {
                    summary: { threadRuntimeStatus: { type: state.fallback } },
                    latestTurnId: state.turn,
                };
            return atom === "view"
                ? { threadRuntimeStatus: { type: state.status } }
                : { threadRuntimeStatus: { type: state.fallback }, latestTurnId: state.turn };
        },
    };
    const current = {
        ...modules,
        Biv6: { Bt: "view", hO: "summary" },
        qKlE: { P: "query" },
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
    const run = (operation: Parameters<typeof windowArchive>[2]) =>
        windowArchive(
            load,
            scope,
            operation,
            () => state.live,
            abort.signal,
            currentRenderer,
            receipts,
        );
    const prepare = (interactive = true) =>
        run({ ...target, action: "prepare", interactive, active: false });
    const archive = (approved: ArchiveImpact) =>
        run({ ...target, action: "archive", approved, active: false, sideChat: true });
    return {
        state,
        prepare,
        archive,
        run,
        abort,
        restore: () => run({ ...target, action: "restore" }),
    };
}

for (const running of [false, true])
    test(`scheduled native archive with running=${running} requires confirmation and rechecks the original task on its SSH host`, async () => {
        const { state, prepare, archive } = fixture();
        state.task = task;
        if (running) state.fallback = "active";
        assert.equal((await prepare(false)).status, "rejected");
        assert.deepEqual(state.dialogs, []);
        assert.equal((await prepare()).status, "rejected");
        assert.deepEqual(state.dialogs, [{ running, name: task.name }]);
        state.confirm = true;
        const approved = await prepare();
        assert(approved.status === "approved");
        state.refresh = () => {
            state.task = { ...task, id: "replaced" };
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
        { task },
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
        state.task = ignored;
        assert.equal((await prepare(false)).status, "approved");
    }
    state.task = task;
    assert.equal((await prepare(false)).status, "rejected");
    assert.deepEqual(state.writes, []);
});

test("the current native list row nests runtime status but keeps the turn on the row", async () => {
    const { state, prepare, archive, restore } = fixture(true);
    state.fallback = "active";
    state.task = task;
    assert.equal((await prepare(false)).status, "rejected");
    assert.equal((await prepare()).status, "rejected");
    assert.deepEqual(state.dialogs, [{ running: true, name: task.name }]);
    assert.deepEqual(state.writes, []);
    state.confirm = true;
    const approved = await prepare();
    assert(approved.status === "approved");
    assert.equal(approved.impact.turn, state.turn);
    state.task = null;
    assert.equal((await archive(approved.impact)).status, "rejected");
    state.task = task;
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
