import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudIssue } from "../../i18n/wire/cloud.js";
import type { CloudActivity } from "../cloud-activity.js";
import { type CloudConversation, cloudConversation } from "../cloud-directory.js";
import {
    type CloudArchiveTurn,
    type CloudChange,
    cloudArchiveSelection,
    confirmCloudMutation,
    parseCloudWrite,
} from "./cloud-mutation.js";

const work = cloudConversation({
    conversation_origin: "tpp",
    id: "10000000-0000-4000-8000-000000000000",
    is_archived: false,
    title: "Original",
    update_time: 20,
});

test("a changed cloud title rejects a stale edit before dispatch", async () => {
    const result = await confirmCloudMutation(
        { kind: "rename", title: "Draft", previousTitle: "Old" },
        {
            read: async () => work,
            send: async () => assert.fail("a stale edit was dispatched"),
            current() {},
            pause: async () => assert.fail(),
        },
    );
    assert.equal(result.status, "rejected");
    assert.equal(result.row, work);
});

test("a restore from stale history confirms an already active conversation without sending", async () => {
    const result = await confirmCloudMutation(
        { kind: "archive", archived: false, updatedAt: 0 },
        {
            read: async () => work,
            send: async () => assert.fail("restoring an active conversation sent a write"),
            current() {},
            pause: async () => assert.fail(),
        },
    );
    assert.deepEqual(result, { status: "confirmed", row: work });
});

test("a restore checks the current App source before sending", async () => {
    const unsupported = { ...work, archived: true, origin: "unknown" };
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

const rename = { kind: "rename", title: "Draft", previousTitle: work.title } as const;

const restrictedRows = [
    { value: { ...work, archived: true }, reason: cloudIssue.restoreFirst, status: "archive" },
    {
        value: {
            ...work,
            activity: {
                turnId: work.id,
                phase: null,
                replyAt: null,
                unattributedInterruptionAt: 20,
            },
        },
        reason: cloudIssue.interruption,
        status: "unresolved interruption",
    },
];

for (const { value: row, reason, status } of restrictedRows) {
    test(`Work rejects stale rename after ${status}`, async () => {
        const result = await confirmCloudMutation(rename, {
            read: async () => row,
            send: async () => assert.fail("a restricted conversation sent a write"),
            current() {},
            pause: async () => {},
        });
        assert.equal(result.status, "rejected");
        assert.equal(result.message, reason);
        assert.equal(result.row, row);
    });
}

const archivePrechecks = [
    { state: "running", value: { ...work, running: true }, reason: cloudIssue.archiveVersion },
    {
        state: "unresolved interruption",
        value: {
            ...work,
            activity: {
                turnId: work.id,
                phase: null,
                replyAt: null,
                unattributedInterruptionAt: 20,
            },
        },
        reason: cloudIssue.archiveVersion,
    },
    {
        state: "newer timestamp",
        value: { ...work, updatedAt: 30 },
        reason: cloudIssue.sessionChanged,
    },
    {
        state: "older timestamp",
        value: { ...work, updatedAt: 15 },
        reason: cloudIssue.sessionChanged,
    },
    {
        state: "missing timestamp",
        value: { ...work, updatedAt: null },
        reason: cloudIssue.sessionChanged,
    },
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
        assert.equal(result.message, reason);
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
    const current = { ...work, activity: finishedActivity(turn), updatedAt: 30 };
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
        { ...work, activity: finishedActivity(laterInput) },
        { ...work, activity: finishedActivity(regenerated) },
        { ...work, activity: finishedActivity({ ...turn, messageId: "regenerated" }) },
        { ...work, activity: null },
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
    assert.deepEqual(parseCloudWrite(work.id, { ...input, change }).change, change);
    assert.throws(() => parseCloudWrite(work.id, { ...input, change: { ...change, turn: {} } }));
});

test("an archive with a lost reply is read back without resending it", async () => {
    let reads = 0;
    let writes = 0;
    const current = { ...work, activity: finishedActivity(turn) };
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
    const finished = { ...work, activity: finishedActivity(turn) };
    const external = { ...work, running: true, updatedAt: 25 };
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
    const external = { ...work, title: "Other client's title" };
    const change = { kind: "rename", title: "Enhancer title", previousTitle: work.title } as const;
    let row = work;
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
    assert.equal(result.message, cloudIssue.nativeProject);
});

test("a cloud write reply cannot deliver after the App workspace changes", async () => {
    let active = true;
    const mutation = confirmCloudMutation(
        { kind: "archive", archived: true, updatedAt: 20, turn },
        {
            read: async () => {
                assert(active, "readback in another workspace");
                return { ...work, activity: finishedActivity(turn) };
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
        { ...work, activity: pending },
        { ...work, activity: undated },
        { ...work, phaseConflict: "branch" as const },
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
    const activity = { turnId: work.id, phase: null, replyAt: null };
    for (const row of [
        work,
        { ...work, updatedAt: null },
        { ...work, running: true },
        { ...work, activity: { ...activity, waiting: "input" as const } },
        { ...work, activity: { ...activity, waiting: "approval" as const } },
        { ...work, activity: { ...activity, handoff: true as const } },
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
        assert.equal((await dispatch(row)).status, "confirmed");
        assert.equal(sent, 1);
    }
});

test("a rename matching the placeholder needs a literal readback and is then idempotent", async () => {
    const missing = cloudConversation({
        id: work.id,
        conversation_origin: "tpp",
        is_archived: false,
    });
    const change = { kind: "rename", title: missing.title, previousTitle: missing.title } as const;
    let observed = missing;
    let sent = 0;
    const mutate = () =>
        confirmCloudMutation(change, {
            read: async () => observed,
            send: async () => {
                sent++;
            },
            current() {},
            pause: async () => {},
        });
    assert.deepEqual(await mutate(), { status: "pending" });
    assert.equal(sent, 1);
    observed = cloudConversation({
        id: work.id,
        title: missing.title,
        conversation_origin: "tpp",
        is_archived: false,
    });
    assert.deepEqual(await mutate(), { status: "confirmed", row: observed });
    assert.equal(sent, 1);
});
