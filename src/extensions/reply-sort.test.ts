import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeCardId, type HostId, type Thread, type ThreadId } from "./desktop/connection.js";
import { createReplySort } from "./reply-sort.js";

const local = { hostId: "local" as HostId, epoch: "initial" };
const remote = { hostId: "ssh:macbook" as HostId, epoch: "initial" };
const thread = { id: "d3bb318f-5237-45cf-bfb0-93b5bebdc057" as ThreadId, updatedAt: 100 };
const localId = encodeCardId(local.hostId, thread.id);
const remoteId = encodeCardId(remote.hostId, thread.id);
const answer = { id: "final", type: "agentMessage", phase: "final_answer", text: "done" };

function page(completedAt: number) {
    return {
        data: [
            {
                id: "latest",
                status: "completed",
                itemsView: "summary",
                completedAt,
                items: [answer],
            },
        ],
        nextCursor: null,
    };
}

function fixture() {
    let clock = 1000;
    let completedAt = 100;
    let remoteEpoch = remote.epoch;
    let failure = false;
    const calls: HostId[] = [];
    const sort = createReplySort(
        {
            assertCurrent(connection) {
                if (connection.hostId === remote.hostId && connection.epoch !== remoteEpoch)
                    throw new Error("connection retired");
            },
            async turns(connection) {
                calls.push(connection.hostId);
                if (failure) throw new Error("history unreadable");
                return page(completedAt);
            },
        },
        () => clock,
    );
    return {
        sort,
        calls,
        refresh: (connection = local, available = true) =>
            sort.refresh(connection, [thread as Thread], () => (available ? 1000 : undefined)),
        elapse: (ms: number) => {
            clock += ms;
        },
        set: (time: number) => {
            completedAt = time;
        },
        reconnect: () => {
            remoteEpoch = crypto.randomUUID();
            return { ...remote, epoch: remoteEpoch };
        },
        fail: (value: boolean) => {
            failure = value;
        },
    };
}

test("scope, budget and expiry bound the history requests", async () => {
    const mock = fixture();
    mock.sort.scope("view", [localId]);
    await mock.refresh(remote);
    await mock.refresh(local, false);
    assert.deepEqual(mock.calls, []);
    await mock.refresh();
    await mock.refresh();
    assert.deepEqual(mock.calls, [local.hostId]);
    assert.equal(mock.sort.time(localId), 100);
    mock.set(80);
    mock.elapse(12000);
    await mock.refresh();
    assert.equal(mock.sort.time(localId), 80);
    mock.elapse(45000);
    await mock.refresh();
    assert.equal(mock.calls.length, 2);
});

test("a reconnect reads its host and retains the other host's confirmation", async () => {
    const mock = fixture();
    mock.sort.scope("view", [localId, remoteId]);
    await mock.refresh(local);
    await mock.refresh(remote);
    const reconnected = mock.reconnect();
    mock.set(115);
    await mock.refresh(remote);
    assert.equal(mock.sort.time(remoteId), 100);
    await mock.refresh(reconnected);
    assert.equal(mock.sort.time(remoteId), 115);
    assert.equal(mock.sort.time(localId), 100);
});

test("a signaled refresh retries an unreadable history while retaining the confirmed time", async () => {
    const mock = fixture();
    mock.sort.scope("view", [localId]);
    await mock.refresh();
    mock.set(120);
    mock.fail(true);
    mock.sort.invalidate(local, thread.id);
    await mock.refresh();
    assert.equal(mock.sort.time(localId), 100);
    mock.fail(false);
    mock.elapse(4000);
    await mock.refresh();
    assert.equal(mock.sort.time(localId), 120);
});
