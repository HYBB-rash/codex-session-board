import assert from "node:assert/strict";
import { test } from "node:test";
import type { CloudActivity } from "../cloud-activity.js";
import { type CloudConversation, cloudConversation } from "../cloud-directory.js";
import {
    type CloudArchiveTurn,
    type CloudChange,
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

const metadataChanges: CloudChange[] = [
    { kind: "rename", title: "Draft", previousTitle: chat.title },
    { kind: "project", projectId: "g-p-other", previousProjectId: null },
];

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
        for (const change of metadataChanges) {
            test(`${origin === null ? "Chat" : "Work"} rejects stale ${change.kind} after ${status}`, async () => {
                const row = { ...value, origin };
                const result = await confirmCloudMutation(change, {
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
}

const archivePrechecks = [
    { value: { ...chat, running: true }, reason: /正在执行/ },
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
    },
    { value: { ...chat, updatedAt: 30 }, reason: /已经变更/ },
    { value: { ...chat, updatedAt: 15 }, reason: /已经变更/ },
    { value: { ...chat, updatedAt: null }, reason: /尚未确认更新时间/ },
];

for (const { value, reason } of archivePrechecks) {
    test(`an archive from a saved card checks the current App state for ${reason.source}`, async () => {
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

const turn = { turnId: "10000000-0000-4000-8000-000000000001", endedAt: 20 };
const finishedActivity = ({ turnId, endedAt }: CloudArchiveTurn): CloudActivity => ({
    turnId,
    replyAt: endedAt,
    phase: {
        turnId,
        at: endedAt,
        key: JSON.stringify([turnId, "review", []]),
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
    const archived = { ...chat, archived: true };
    const result = await confirmCloudMutation(
        { kind: "archive", archived: true, updatedAt: 20 },
        {
            read: async () => (++reads === 3 ? archived : chat),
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

test("a project move verifies the previous project and reads an uncertain result back by ID", async () => {
    const change = { kind: "project", projectId: "g-p-other", previousProjectId: null } as const;
    const moved = { ...chat, projectId: change.projectId };
    let reads = 0;
    let writes = 0;
    const result = await confirmCloudMutation(change, {
        read: async () => (++reads >= 3 ? moved : chat),
        async send(sent, previous) {
            assert.deepEqual(sent, change);
            assert.equal(previous, chat);
            writes++;
            throw new Error("reply lost");
        },
        current() {},
        pause: async () => {},
    });
    assert.deepEqual(result, { status: "confirmed", row: moved });
    assert.equal(writes, 1);
    const changedElsewhere = { ...chat, projectId: "g-p-newer" };
    const rejected = await confirmCloudMutation(change, {
        read: async () => changedElsewhere,
        send: async () => assert.fail("moved a conversation from an outdated project"),
        current() {},
        pause: async () => assert.fail(),
    });
    assert.equal(rejected.status, "rejected");
    assert.equal(rejected.row, changedElsewhere);
});

test("a cloud write reply cannot deliver after the App workspace changes", async () => {
    let active = true;
    const mutation = confirmCloudMutation(
        { kind: "archive", archived: true, updatedAt: 20 },
        {
            read: async () => {
                assert(active, "readback in another workspace");
                return chat;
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
