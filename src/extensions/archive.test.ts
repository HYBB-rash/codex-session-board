import assert from "node:assert/strict";
import { test } from "node:test";
import { archiveIssue } from "../i18n/wire/archive.js";
import { serviceHostIssue } from "../i18n/wire/serviceHost.js";
import {
    type ArchiveBatch,
    type ArchiveItem,
    ArchivePreconditionError,
    ArchiveReadUnavailable,
    type ArchiveTarget,
    createArchive,
    settleArchiveRejection,
} from "./archive.js";
import { type BoardLedger, createLedgerTransactions, emptyLedger } from "./ledger.js";

function harness(
    verify: () => Promise<void> = async () => {},
    respond: () => Promise<void> = async () => {
        throw new Error("归档回执丢失");
    },
    check: (id: string) => void = () => {},
) {
    let ledger: BoardLedger = emptyLedger();
    let scope = "account-a";
    let writes = 0;
    const checked: string[] = [];
    const archived = new Set<string>();
    const create = () => {
        const archive = createArchive({
            ledger: createLedgerTransactions(
                () => scope,
                () => ledger,
                async ({ next }) => {
                    ledger = JSON.parse(JSON.stringify(next)) as BoardLedger;
                },
            ),
            async isArchived(id) {
                checked.push(id);
                check(id);
                return archived.has(id);
            },
        });
        const submission = {
            verify,
            async rejectExpired() {},
            async write({ id }: ArchiveItem) {
                if (id === "rejected") throw new ArchivePreconditionError("位置已变更");
                writes++;
                await respond();
            },
        };
        return {
            ...archive,
            single: (candidate: ArchiveTarget, attemptId?: string) =>
                archive.single(candidate, submission, attemptId),
        };
    };
    return {
        create,
        archived,
        checked,
        writes: () => writes,
        loadBatch(id: string, items: ArchiveItem[], finishedAt: number | null = null) {
            ledger.batches = [{ id, items, createdAt: 1, finishedAt }];
        },
        closeBatch(id: string): ArchiveBatch {
            const batch = ledger.batches.find((entry) => entry.id === id);
            assert.ok(batch);
            batch.finishedAt = Date.now() / 1000;
            return batch;
        },
        changeScope: () => {
            scope = "account-b";
        },
    };
}

const item = (id: string): ArchiveTarget => ({
    id,
    title: id,
    version: 1,
    inputVersion: 2,
    sectionVersion: "expected",
});

function pauseVerification() {
    let entered!: () => void;
    let finish!: () => void;
    let fail!: (error: Error) => void;
    const started = new Promise<void>((resolve) => {
        entered = resolve;
    });
    const result = new Promise<void>((resolve, reject) => {
        finish = resolve;
        fail = reject;
    });
    const fixture = harness(() => {
        entered();
        return result;
    });
    return { fixture, started, finish, fail };
}

test("reopening an incomplete archive batch checks submitted items and never resends them", async (testContext) => {
    let time = 1000;
    testContext.mock.method(Date, "now", () => time);
    const fixture = harness();
    const batchId = crypto.randomUUID();
    const first = item("sent");
    const untouched = item("not sent");
    fixture.loadBatch(batchId, [
        { ...first, status: "pending", checkedAt: 1, message: "Error: 归档回执丢失" },
        { ...untouched, status: "awaiting" },
    ]);
    const reopened = fixture.create();
    fixture.archived.add(first.id);
    time = 2500;
    assert.deepEqual(
        (await reopened.check(batchId)).items.map(({ status, checkedAt }) => [status, checkedAt]),
        [
            ["verified", 2.5],
            ["awaiting", undefined],
        ],
    );
    await assert.rejects(reopened.single(untouched, batchId), { message: archiveIssue.idUsed });
    assert.deepEqual(fixture.checked, [first.id]);
    assert.equal(fixture.writes(), 0);
});

test("a disconnected archive host leaves its receipt pending and does not block a healthy host", async (testContext) => {
    let time = 1000;
    testContext.mock.method(Date, "now", () => time);
    const host = "remote-ssh-discovered:archive-fixture";
    const local = item("00000000-0000-4000-8000-000000000031");
    const remote = item(JSON.stringify([host, local.id]));
    let connected = true;
    const fixture = harness(undefined, undefined, (id) => {
        if (!connected && id === remote.id)
            throw new ArchiveReadUnavailable(`Codex 连接已断开 (${host})`);
    });
    const batchId = crypto.randomUUID();
    const pending = { ...remote, status: "pending", checkedAt: 1 } as const;
    fixture.loadBatch(batchId, [pending, { ...local, status: "pending", checkedAt: 1 }], 1);

    connected = false;
    fixture.archived.add(local.id);
    time = 2000;
    const checked = await fixture.create().check(batchId);
    assert.deepEqual(checked.items[0], pending);
    assert.equal(checked.items[1]?.status, "verified");
    assert.equal(checked.items[1]?.checkedAt, 2);
    assert.deepEqual(fixture.checked, [remote.id, local.id]);

    connected = true;
    fixture.archived.add(remote.id);
    time = 3000;
    const recovered = await fixture.create().check(batchId);
    assert.equal(recovered.items[0]?.status, "verified");
    assert.equal(recovered.items[0]?.checkedAt, 3);
    assert.deepEqual(recovered.items[1], checked.items[1]);
    assert.equal(fixture.writes(), 0);
});

test("a native archive check still stops on an account authority failure", async () => {
    const failure = new Error(serviceHostIssue.account);
    let authorized = true;
    const fixture = harness(undefined, undefined, () => {
        if (!authorized) throw failure;
    });
    const batchId = crypto.randomUUID();
    const archive = fixture.create();
    const first = item("pending-first");
    const second = item("pending-second");
    fixture.loadBatch(batchId, [
        { ...first, status: "pending" },
        { ...second, status: "pending" },
    ]);
    authorized = false;
    await assert.rejects(fixture.create().check(batchId), (error) => error === failure);
    assert.deepEqual(fixture.checked, [first.id]);
    assert.deepEqual(
        archive.batches()[0]?.items.map(({ status }) => status),
        ["pending", "pending"],
    );
});

test("a successful archive readback cannot write after the account changes", async () => {
    for (const replay of [false, true]) {
        const id = crypto.randomUUID();
        const candidate = item("archived");
        const fixture = harness(
            undefined,
            async () => {},
            () => fixture.changeScope(),
        );
        fixture.archived.add(candidate.id);
        const archive = fixture.create();
        if (replay) fixture.loadBatch(id, [{ ...candidate, status: "pending" }]);
        const result = replay ? archive.check(id) : archive.single(candidate, id);
        await assert.rejects(result, { message: serviceHostIssue.archiveAccount });
        assert.deepEqual(fixture.checked, [candidate.id]);
        assert.equal(archive.batches()[0]?.items[0]?.status, "pending");
        assert.equal(fixture.writes(), replay ? 0 : 1);
    }
});

test("a definite archive failure allows a new click while replaying the old click stays read-only", async () => {
    const fixture = harness();
    const original = fixture.create();
    const candidate = item("rejected");
    const operation = crypto.randomUUID();
    const first = await original.single(candidate, operation);
    assert.equal(first.status, "rejected");
    assert.equal(fixture.writes(), 0);
    assert.deepEqual(fixture.checked, []);
    assert.deepEqual(await original.single(candidate, operation), first);
    assert.equal((await original.single(candidate)).status, "rejected");
    assert.equal(original.batches().length, 2);
});

test("an archive ledger update queued before an account switch cannot commit after it", async () => {
    const fixture = harness();
    const archive = fixture.create();
    const task = archive.single(item("stale"));
    fixture.changeScope();
    await assert.rejects(task, { message: serviceHostIssue.archiveAccount });
    assert.deepEqual(archive.batches(), []);
});

test("a lost native receipt after an account switch leaves the registered item pending", async () => {
    const fixture = harness(undefined, async () => {
        fixture.changeScope();
        throw new Error("receipt lost");
    });
    const archive = fixture.create();
    await assert.rejects(archive.single(item("sent")), {
        message: serviceHostIssue.archiveAccount,
    });
    const [batch] = archive.batches();
    assert.equal(batch?.items[0]?.status, "pending");
    assert.equal(batch?.items[0]?.archivedAt, undefined);
    assert.equal(batch?.finishedAt, null);
    assert.equal(fixture.writes(), 1);
    assert.deepEqual(fixture.checked, []);
});

test("a successful native archive receipt cannot update a pending item after an account switch", async () => {
    const fixture = harness(undefined, async () => fixture.changeScope());
    const archive = fixture.create();
    await assert.rejects(archive.single(item("sent")), {
        message: serviceHostIssue.archiveAccount,
    });
    const [batch] = archive.batches();
    assert.equal(batch?.items[0]?.status, "pending");
    assert.equal(batch?.items[0]?.archivedAt, undefined);
    assert.equal(batch?.finishedAt, null);
    assert.equal(fixture.writes(), 1);
    assert.deepEqual(fixture.checked, []);
});

test("an expired archive rejection cannot replace native evidence added by another reader", () => {
    const batchId = crypto.randomUUID();
    const pending = { ...item("sent"), status: "pending", checkedAt: 1 } as const;
    const rejection = { batchId, pending, status: "rejected", reason: "visit ended" } as const;
    const newer: ArchiveItem[] = [
        { ...pending, status: "verified" },
        { ...pending, archivedAt: 2 },
        { ...pending, checkedAt: 2, message: "readback was inconclusive" },
    ];
    for (const latest of newer) {
        const ledger: BoardLedger = {
            ...emptyLedger(),
            batches: [
                { id: batchId, items: [latest], createdAt: 1, finishedAt: null, single: true },
            ],
        };
        assert.equal(settleArchiveRejection(ledger, rejection), ledger);
    }
});

test("an archive attempt keeps its original target and can be replayed without sending again", async () => {
    const fixture = harness();
    const original = fixture.create();
    const batchId = crypto.randomUUID();
    const first = item("first");
    const result = await original.single(first, batchId);
    assert.equal(result.status, "pending");
    assert.deepEqual(await original.single(first, batchId), result);
    for (const replacement of [
        { ...first, title: "other selection" },
        { ...first, version: 4 },
        { ...first, inputVersion: 5 },
        { ...first, sectionVersion: "unexpected" },
        item("different session"),
    ]) {
        await assert.rejects(original.single(replacement, batchId), {
            message: archiveIssue.fixed,
        });
    }
    assert.deepEqual(original.batches()[0]?.items, [result]);
    assert.equal(fixture.writes(), 1);
});

test("finishing a batch during preflight leaves the item unsubmitted", async () => {
    const { fixture, started, finish } = pauseVerification();
    const batchId = crypto.randomUUID();
    const result = fixture.create().single(item("awaiting"), batchId);
    await started;
    const finished = fixture.closeBatch(batchId);
    assert.equal(finished.items[0]?.status, "awaiting");
    finish();
    assert.equal((await result).status, "awaiting");
    assert.deepEqual(await fixture.create().check(batchId), finished);
    assert.deepEqual(fixture.checked, []);
    assert.equal(fixture.writes(), 0);
});

test("a failed preflight cannot change an item after its batch finishes", async () => {
    const { fixture, started, fail } = pauseVerification();
    const id = crypto.randomUUID();
    const result = fixture.create().single(item("unchanged"), id);
    await started;
    fixture.closeBatch(id);
    fail(new ArchivePreconditionError("输入版本已变更"));
    assert.equal((await result).status, "awaiting");
    assert.equal(fixture.writes(), 0);
});

test("an item claimed before its batch finishes still records the native result", async () => {
    let started!: () => void;
    const inFlight = new Promise<void>((resolve) => {
        started = resolve;
    });
    let confirm!: () => void;
    const receipt = new Promise<void>((resolve) => {
        confirm = resolve;
    });
    const fixture = harness(
        async () => {},
        () => {
            started();
            return receipt;
        },
    );
    const archive = fixture.create();
    const id = crypto.randomUUID();
    const candidate = item("claimed");
    const result = archive.single(candidate, id);
    await inFlight;
    const finished = fixture.closeBatch(id);
    assert.equal(finished.items[0]?.status, "pending");
    fixture.archived.add(candidate.id);
    confirm();
    assert.equal((await result).status, "archived");
    const stored = await fixture.create().check(id);
    assert.equal(stored.items[0]?.status, "archived");
    assert.equal(stored.finishedAt, finished.finishedAt);
    assert.equal(fixture.writes(), 1);
});
