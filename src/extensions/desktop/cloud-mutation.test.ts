import assert from "node:assert/strict";
import { test } from "node:test";
import type { CloudActivity } from "../cloud-activity.js";
import { type CloudConversation, cloudConversation } from "../cloud-directory.js";
import {
    type CloudArchiveTurn,
    type CloudChange,
    cloudArchiveSelection,
    confirmCloudMutation,
    parseCloudWrite,
} from "./cloud-mutation.js";

const chat = cloudConversation({
    id: "10000000-0000-4000-8000-000000000000",
    is_archived: false,
    title: "Original",
    update_time: 20,
});

test("a changed cloud title rejects a stale edit before dispatch", async () => {
    const result = await confirmCloudMutation(
        { kind: "rename", title: "Draft", previousTitle: "Old" },
        {
            read: async () => chat,
            send: async () => assert.fail("a stale edit was dispatched"),
            current() {},
            pause: async () => assert.fail(),
        },
    );
    assert.equal(result.status, "rejected");
    assert.equal(result.row, chat);
});

test("a restore from stale history confirms an already active conversation without sending", async () => {
    const result = await confirmCloudMutation(
        { kind: "archive", archived: false, updatedAt: 0 },
        {
            read: async () => chat,
            send: async () => assert.fail("restoring an active conversation sent a write"),
            current() {},
            pause: async () => assert.fail(),
        },
    );
    assert.deepEqual(result, { status: "confirmed", row: chat });
});

test("a restore checks the current App source before sending", async () => {
    const unsupported = { ...chat, archived: true, origin: "unknown" };
    const result = await confirmCloudMutation(
        { kind: "archive", archived: false, updatedAt: 0 },
        {
            read: async () => unsupported,
            send: async () => assert.fail("restoring an unsupported source sent a write"),
            current() {},
            pause: async () => assert.fail(),
        },
    );
    assert.equal(result.status, "rejected");
    assert.equal(result.row, unsupported);
});

const rename = { kind: "rename", title: "Draft", previousTitle: chat.title } as const;

const restrictedRows = [
    { value: { ...chat, archived: true }, reason: /请先恢复会话/, status: "archive" },
    {
        value: {
            ...chat,
            activity: {
                turnId: chat.id,
                phase: null,
                replyAt: null,
                unattributedInterruptionAt: 20,
            },
        },
        reason: /中断原因尚未确认/,
        status: "unresolved interruption",
    },
];

for (const origin of [null, "tpp"] as const) {
    for (const { value, reason, status } of restrictedRows) {
        test(`${origin === null ? "Chat" : "Work"} rejects stale rename after ${status}`, async () => {
            const row = { ...value, origin };
            const result = await confirmCloudMutation(rename, {
                read: async () => row,
                send: async () => assert.fail("a restricted conversation sent a write"),
                current() {},
                pause: async () => {},
            });
            assert.equal(result.status, "rejected");
            assert.match(result.message, reason);
            assert.equal(result.row, row);
        });
    }
}

const archivePrechecks = [
    { state: "running", value: { ...chat, running: true }, reason: /目标版本/ },
    {
        state: "unresolved interruption",
        value: {
            ...chat,
            activity: {
                turnId: chat.id,
                phase: null,
                replyAt: null,
                unattributedInterruptionAt: 20,
            },
        },
        reason: /目标版本/,
    },
    { state: "newer timestamp", value: { ...chat, updatedAt: 30 }, reason: /已经变更/ },
    { state: "older timestamp", value: { ...chat, updatedAt: 15 }, reason: /已经变更/ },
    { state: "missing timestamp", value: { ...chat, updatedAt: null }, reason: /已经变更/ },
];

for (const { state, value, reason } of archivePrechecks) {
    test(`an archive from a saved card checks the current App state for ${state}`, async () => {
        const result = await confirmCloudMutation(
            { kind: "archive", archived: true, updatedAt: 20 },
            {
                read: async () => value,
                send: async () => assert.fail("archiving a changed conversation sent a write"),
                current() {},
                pause: async () => assert.fail(),
            },
        );
        assert.equal(result.status, "rejected");
        assert.match(result.message, reason);
        assert.equal(result.row, value);
    });
}

const turn: CloudArchiveTurn = {
    turnId: "10000000-0000-4000-8000-000000000001",
    endedAt: 20,
    messageId: "answer",
    state: "review",
};
const finishedActivity = ({ turnId, endedAt, messageId }: CloudArchiveTurn): CloudActivity => ({
    turnId,
    replyAt: endedAt,
    phase: {
        turnId,
        at: endedAt,
        key: JSON.stringify([turnId, "review", ["message", messageId]]),
        state: "review",
        terminal: true,
        reason: "",
    },
});

test("a fresh App read can archive the same finished turn after the directory timestamp changes", async () => {
    const current = { ...chat, activity: finishedActivity(turn), updatedAt: 30 };
    const archived = { ...current, archived: true };
    let dispatched = false;
    const change = { kind: "archive", archived: true, updatedAt: 20, turn } as const;
    const result = await confirmCloudMutation(change, {
        read: async () => (dispatched ? archived : current),
        async send(request, before) {
            assert.equal(request, change);
            assert.equal(before, current);
            dispatched = true;
        },
        current() {},
        pause: async () => assert.fail(),
    });
    assert.deepEqual(result, { status: "confirmed", row: archived });
});

test("archive readback refuses new input and regenerated replies at the same directory timestamp", async () => {
    const laterInput = { ...turn, turnId: "10000000-0000-4000-8000-000000000002" };
    const regenerated = { ...turn, endedAt: 25 };
    const cases = [
        { ...chat, activity: finishedActivity(laterInput) },
        { ...chat, activity: finishedActivity(regenerated) },
        { ...chat, activity: finishedActivity({ ...turn, messageId: "regenerated" }) },
        { ...chat, activity: null },
    ];
    for (const value of cases) {
        const result = await confirmCloudMutation(
            { kind: "archive", archived: true, updatedAt: 20, turn },
            {
                read: async () => value,
                send: async () =>
                    assert.fail("archiving without the matching terminal turn sent a write"),
                current() {},
                pause: async () => assert.fail(),
            },
        );
        assert.equal(result.status, "rejected");
        assert.equal(result.row, value);
    }
});

test("the native archive request preserves its validated terminal turn", () => {
    const input = {
        boardRoute: "10000000-0000-4000-8000-000000000003",
        generation: "10000000-0000-4000-8000-000000000004",
    };
    const change = { kind: "archive", archived: true, updatedAt: 20, turn };
    assert.deepEqual(parseCloudWrite(chat.id, { ...input, change }).change, change);
    assert.throws(() => parseCloudWrite(chat.id, { ...input, change: { ...change, turn: {} } }));
});

test("an archive with a lost reply is read back without resending it", async () => {
    let reads = 0;
    let writes = 0;
    const current = { ...chat, activity: finishedActivity(turn) };
    const archived = { ...current, archived: true };
    const result = await confirmCloudMutation(
        { kind: "archive", archived: true, updatedAt: 20, turn },
        {
            read: async () => (++reads === 3 ? archived : current),
            send: async () => {
                writes++;
                throw new Error("connection lost");
            },
            current() {},
            pause: async () => {},
        },
    );
    assert.deepEqual(result, { status: "confirmed", row: archived });
    assert.equal(writes, 1);
});

test("a turn started elsewhere after archive dispatch requires native readback", async () => {
    const finished = { ...chat, activity: finishedActivity(turn) };
    const external = { ...chat, running: true, updatedAt: 25 };
    const change = { kind: "archive", archived: true, updatedAt: 20, turn } as const;
    let row: CloudConversation = finished;
    let sent = 0;
    const ports = {
        read: async () => row,
        async send() {
            sent++;
            row = external;
        },
        current() {},
        pause: async () => {},
    };
    assert.deepEqual(await confirmCloudMutation(change, ports), { status: "pending" });
    const retry = await confirmCloudMutation(change, ports);
    assert.equal(retry.status, "rejected");
    assert.equal(retry.row, external);
    assert.equal(sent, 1);
});

test("an external title after dispatch is read back and a retry cannot overwrite it", async () => {
    const external = { ...chat, title: "Other client's title" };
    const change = { kind: "rename", title: "Enhancer title", previousTitle: chat.title } as const;
    let row = chat;
    let sent = 0;
    const ports = {
        read: async () => row,
        async send() {
            sent++;
            row = external;
        },
        current() {},
        pause: async () => {},
    };
    assert.deepEqual(await confirmCloudMutation(change, ports), { status: "pending" });
    const retry = await confirmCloudMutation(change, ports);
    assert.equal(retry.status, "rejected");
    assert.equal(retry.row, external);
    assert.equal(sent, 1);
});

test("a stale project move cannot start a read or dispatch even on explicit retry", async () => {
    const change = { kind: "project", projectId: "g-p-other", previousProjectId: null };
    const result = await confirmCloudMutation(change as unknown as CloudChange, {
        read: async () => assert.fail("read the retired action"),
        send: async () => assert.fail("sent the retired action"),
        current() {},
        pause: async () => assert.fail(),
    });
    assert.equal(result.status, "rejected");
    assert.match(result.message, /客户端原生菜单/);
});

test("a cloud write reply cannot deliver after the App workspace changes", async () => {
    let active = true;
    const mutation = confirmCloudMutation(
        { kind: "archive", archived: true, updatedAt: 20, turn },
        {
            read: async () => {
                assert(active, "readback in another workspace");
                return { ...chat, activity: finishedActivity(turn) };
            },
            send: async () => {
                active = false;
            },
            current() {
                if (!active) throw new Error("workspace changed");
            },
            pause: async () => assert.fail(),
        },
    );
    await assert.rejects(mutation, /workspace changed/);
});

test("a current summary timestamp cannot authorize a conflicted or undated reply even without a turn argument", async () => {
    const finished = finishedActivity(turn);
    assert(finished.phase);
    const pending = { turnId: turn.turnId, replyAt: null, phase: null, pendingReply: "reply" };
    const undated = {
        turnId: turn.turnId,
        phase: { ...finished.phase, at: null },
        verifiedReply: "reply",
        replyAt: null,
    };
    for (const row of [
        { ...chat, activity: pending },
        { ...chat, activity: undated },
        { ...chat, phaseConflict: "branch" as const },
    ]) {
        for (const hint of [{}, { turn }]) {
            const result = await confirmCloudMutation(
                { kind: "archive", archived: true, updatedAt: 20, ...hint },
                {
                    current() {},
                    pause: async () => {},
                    read: async () => row,
                    send: async () => assert.fail("archive dispatched"),
                },
            );
            assert.equal(result.status, "rejected");
        }
    }
});

test("an archive binds the visible summary, selected branch and live request without requiring a terminal turn", async () => {
    const activity = { turnId: chat.id, phase: null, replyAt: null };
    for (const row of [
        chat,
        { ...chat, updatedAt: null },
        { ...chat, running: true },
        { ...chat, activity: { ...activity, waiting: "input" as const } },
        { ...chat, activity: { ...activity, waiting: "approval" as const } },
        { ...chat, activity: { ...activity, handoff: true as const } },
    ]) {
        let sent = 0;
        const selection = cloudArchiveSelection(row, 0);
        const dispatch = (current: CloudConversation) =>
            confirmCloudMutation(
                { kind: "archive", archived: true, updatedAt: 20, turn: selection },
                {
                    read: async () => (sent ? { ...current, archived: true } : current),
                    current() {},
                    send: async () => {
                        sent++;
                    },
                    pause: async () => assert.fail(),
                },
            );
        assert.equal(
            (await dispatch({ ...row, activity: { ...activity, turnId: crypto.randomUUID() } }))
                .status,
            "rejected",
        );
        assert.equal((await dispatch({ ...row, updatedAt: 45 })).status, "rejected");
        assert.equal((await dispatch({ ...row, nativeReadOnly: true })).status, "rejected");
        const transferred = "activity" in row && row.activity?.handoff;
        assert.equal((await dispatch(row)).status, transferred ? "rejected" : "confirmed");
        assert.equal(sent, transferred ? 0 : 1);
    }
});
