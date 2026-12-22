import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { cloudConversation } from "../../../extensions/cloud-directory.js";
import {
    type CloudWrite,
    type CloudWriteResult,
    cloudWriteRetryDelayMs,
    confirmCloudMutation,
    parseCloudWrite,
} from "../../../extensions/desktop/cloud-mutation.js";
import { accountKey, isThreadId } from "../../../extensions/desktop/identity.js";
import { cloudWriteJournal } from "./cloud-write-journal.js";
import { cloudWriteStore } from "./cloud-write-store.js";
import { cloudWorkspaceScope } from "./storage.js";

function persistConfirmation(result: Extract<CloudWriteResult, { status: "confirmed" }>) {
    return result;
}

test("a live cloud write blocks a second process from retrying or settling its receipt", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "cloud-write-process-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const id = "10000000-0000-4000-8000-000000000000";
    const sibling = "20000000-0000-4000-8000-000000000000";
    assert(isThreadId(id));
    const command = {
        ...parseCloudWrite(id, {
            boardRoute: id,
            generation: id,
            change: { kind: "archive", archived: true, updatedAt: 0 },
        }),
        accountId: "account",
        userId: "user",
    };
    const scope = cloudWorkspaceScope(accountKey(command));
    const journal = cloudWriteJournal(directory, () => 1000);
    let finish!: (result: CloudWriteResult) => void;
    let sending!: () => void;
    const paused = new Promise<CloudWriteResult>((resolve) => {
        finish = resolve;
    });
    const entered = new Promise<void>((resolve) => {
        sending = resolve;
    });
    const inFlight = journal.dispatch(
        command,
        () => true,
        () => {
            sending();
            return paused;
        },
        persistConfirmation,
    );
    await Promise.race([entered, inFlight.then(() => assert.fail("write never dispatched"))]);
    try {
        const { stdout } = await promisify(execFile)(process.execPath, [
            "-e",
            `const journal = require(process.argv[1]).cloudWriteJournal(process.argv[2], () => 17000);
             const [command, scope, sibling] = JSON.parse(process.argv[3]);
             (async () => {
                 const [write] = journal.pending(scope);
                 const settled = journal.settle(scope, write, () => true) ?? false;
                 let sends = 0;
                 const send = async () => { sends++; return { status: "pending" }; };
                 const retry = await journal.dispatch({ ...command, retryPending: true }, () => true, send, () => {});
                 const other = await journal.dispatch({ ...command, id: sibling }, () => true, send, () => {});
                 console.log(JSON.stringify({ settled, retry, other, sends }));
             })().catch(error => { console.error(error); process.exitCode = 1; });`,
            join(__dirname, "cloud-write-journal.js"),
            directory,
            JSON.stringify([command, scope, sibling]),
        ]);
        assert.deepEqual(JSON.parse(stdout), {
            settled: false,
            retry: { status: "pending" },
            other: { status: "pending" },
            sends: 1,
        });
    } finally {
        finish({ status: "pending" });
        await inFlight;
    }
    assert.deepEqual(
        journal.pending(scope).map((row) => row.id),
        [id, sibling],
    );
    const [write] = journal.pending(scope);
    assert(write);
    assert(journal.settle(scope, write, () => true));
    assert.deepEqual(
        journal.pending(scope).map((row) => row.id),
        [sibling],
    );
});

test("a process crash leaves the cloud intent available to verified readback", {
    timeout: 15000,
}, async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "cloud-write-crash-"));
    const id = "10000000-0000-4000-8000-000000000000";
    assert(isThreadId(id));
    const command = {
        ...parseCloudWrite(id, {
            boardRoute: id,
            generation: id,
            change: { kind: "archive", archived: true, updatedAt: 0 },
        }),
        accountId: "account",
        userId: "user",
    };
    const child = spawn(
        process.execPath,
        [
            "--no-experimental-sqlite",
            "-e",
            `const journal = require(process.argv[1]).cloudWriteJournal(process.argv[2], () => 1000);
         const command = JSON.parse(process.argv[3]);
         journal.dispatch(command, () => true, () => {
             process.send("sending");
             return new Promise(() => setInterval(() => {}, 1000));
         }, () => {}).catch(error => { console.error(error); process.exitCode = 1; });`,
            join(__dirname, "cloud-write-journal.js"),
            directory,
            JSON.stringify(command),
        ],
        { stdio: ["ignore", "ignore", "inherit", "ipc"] },
    );
    const exited = once(child, "exit");
    t.after(async () => {
        child.kill("SIGKILL");
        await exited.catch(() => {});
        rmSync(directory, { recursive: true, force: true });
    });
    assert.equal(
        await Promise.race([
            once(child, "message").then(([message]) => message),
            exited.then(([code]) => `exited ${code}`),
        ]),
        "sending",
    );
    const journal = cloudWriteJournal(directory);
    const scope = cloudWorkspaceScope(accountKey(command));
    const [observed] = journal.pending(scope);
    assert(observed);
    const persist = () => "confirmed";
    assert.equal(journal.settle(scope, observed, persist), undefined);
    assert(child.kill("SIGKILL"));
    await exited;
    assert.equal(
        journal.settle(scope, observed, () => undefined),
        undefined,
    );
    assert.equal(journal.pending(scope)[0]?.receipt, observed.receipt);
    assert.equal(journal.settle(scope, observed, persist), "confirmed");
    assert.deepEqual(journal.pending(scope), []);
});

test("lost cloud writes persist, suppress redispatch, and settle only the matching receipt", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "cloud-write-journal-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const id = "10000000-0000-4000-8000-000000000000";
    assert(isThreadId(id));
    const command = {
        ...parseCloudWrite(id, {
            boardRoute: id,
            generation: id,
            change: { kind: "archive", archived: true, updatedAt: 0 },
        }),
        accountId: "account",
        userId: "user",
    };
    const scope = cloudWorkspaceScope(accountKey(command));
    const journal = cloudWriteJournal(directory);
    const stopped = () => Promise.reject(new Error("renderer disconnected"));
    const allowed = () => true;
    await assert.rejects(
        journal.dispatch(command, allowed, stopped, persistConfirmation),
        /renderer disconnected/,
    );
    const reopened = cloudWriteJournal(directory);
    assert.deepEqual(await reopened.dispatch(command, allowed, stopped, persistConfirmation), {
        status: "pending",
    });
    const late = cloudWriteJournal(directory, () => Number.MAX_SAFE_INTEGER);
    const retry = { ...command, retryPending: true } as CloudWrite & {
        accountId: string;
        userId: string;
    };
    assert.deepEqual(
        await late.dispatch(
            retry,
            allowed,
            async () => assert.fail("pending archive retransmitted"),
            persistConfirmation,
        ),
        { status: "pending" },
    );
    const [first] = reopened.pending(scope);
    assert(first);
    assert(reopened.settle(scope, first, () => true));
    assert.deepEqual(reopened.pending(scope), []);
    await assert.rejects(
        reopened.dispatch(command, allowed, stopped, persistConfirmation),
        /renderer disconnected/,
    );
    assert.equal(
        reopened.settle(scope, first, () => true),
        undefined,
    );
    assert.equal(reopened.pending(scope).length, 1);
});

for (const prior of ["unchanged", "already applied", "edited elsewhere"] as const) {
    test(`an explicit cloud retry preserves its original preconditions when the title is ${prior}`, async (t) => {
        const directory = mkdtempSync(join(tmpdir(), "cloud-write-retry-"));
        t.after(() => rmSync(directory, { recursive: true, force: true }));
        const account = { accountId: "workspace", userId: "user" };
        const scope = cloudWorkspaceScope(accountKey(account));
        const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        assert(isThreadId(id));
        const command = {
            ...account,
            id,
            action: "change",
            boardRoute: id,
            generation: id,
            change: { kind: "rename", previousTitle: "Before", title: "Desired" },
        } satisfies CloudWrite & typeof account;
        const allowed = (identity: string, workspace: string) =>
            identity === accountKey(account) && workspace === scope;
        let clock = 1000;
        const first = cloudWriteJournal(directory, () => clock);
        await first.dispatch(
            command,
            allowed,
            async () => ({ status: "pending" }),
            persistConfirmation,
        );
        const reopened = cloudWriteJournal(directory, () => clock);
        const retry = {
            ...command,
            retryPending: true,
            change: { ...command.change, previousTitle: "Another client's title" },
        } as const;
        const forbidden = async () => assert.fail("sent without an eligible explicit retry");
        assert.deepEqual(await reopened.dispatch(retry, allowed, forbidden, persistConfirmation), {
            status: "pending",
        });
        clock += cloudWriteRetryDelayMs;
        assert.deepEqual(
            await reopened.dispatch(command, allowed, forbidden, persistConfirmation),
            {
                status: "pending",
            },
        );
        const different = { ...retry, change: { ...retry.change, title: "Different" } };
        assert.equal(
            (await reopened.dispatch(different, allowed, forbidden, persistConfirmation)).status,
            "rejected",
        );

        let row = cloudConversation({
            conversation_origin: "tpp",
            id,
            is_archived: false,
            title:
                prior === "unchanged"
                    ? "Before"
                    : prior === "already applied"
                      ? "Desired"
                      : "Another client's title",
        });
        let writes = 0;
        const send = (change: CloudWrite["change"]) => {
            assert.deepEqual(change, command.change);
            return confirmCloudMutation(change, {
                async read() {
                    return row;
                },
                async send() {
                    writes++;
                    row = { ...row, title: "Desired" };
                },
                current() {},
                async pause() {},
            });
        };
        const inFlight = reopened.dispatch(retry, allowed, send, persistConfirmation);
        assert.deepEqual(await reopened.dispatch(retry, allowed, forbidden, persistConfirmation), {
            status: "pending",
        });
        const result = await inFlight;
        assert.equal(result.status, prior === "edited elsewhere" ? "rejected" : "confirmed");
        assert.deepEqual(reopened.pending(scope), []);
        assert.equal(writes, prior === "unchanged" ? 1 : 0);
        assert.equal(
            row.title,
            prior === "edited elsewhere" ? "Another client's title" : "Desired",
        );
    });
}

test("legacy project intents remain readable, cannot be sent again, and do not shadow new operations for the same id", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "cloud-project-history-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const file = join(directory, "cloud-writes.json");
    const account = { accountId: "workspace", userId: "user" };
    const scope = cloudWorkspaceScope(accountKey(account));
    const id = "10000000-0000-4000-8000-000000000000";
    assert(isThreadId(id));
    const change = { kind: "project", projectId: null, previousProjectId: "g-p-old" };
    const move = { id, change, receipt: "retired", retryAt: 0 };
    const invalid = { ...move, receipt: "invalid", change: { ...change, projectId: true } };
    const original = { [scope]: [move, invalid], other: [move] };
    writeFileSync(file, JSON.stringify(original));
    const journal = cloudWriteJournal(directory);
    assert.deepEqual(journal.pending(scope), []);
    const storage = cloudWriteStore(directory);
    assert.deepEqual(storage.historicalProjects(scope), [move]);
    assert.deepEqual(storage.historicalProjects("elsewhere"), []);
    const target = { ...account, id, action: "change", boardRoute: id, generation: id } as const;
    const legacy = { ...target, change, retryPending: true } as unknown as CloudWrite &
        typeof account;
    const rejected = await journal.dispatch(
        legacy,
        () => true,
        async () => assert.fail("replayed a legacy project move"),
        persistConfirmation,
    );
    assert.equal(rejected.status, "rejected");
    assert.equal(readFileSync(file, "utf8"), JSON.stringify(original));
    const rename = { kind: "rename", title: "New", previousTitle: "Old" } as const;
    const sent = await journal.dispatch(
        { ...target, change: rename },
        () => true,
        async (value) => {
            assert.deepEqual(value, rename);
            return { status: "pending" };
        },
        persistConfirmation,
    );
    assert.equal(sent.status, "pending");
    const reopened = cloudWriteJournal(directory);
    const [entry] = reopened.pending(scope);
    assert(entry);
    assert.deepEqual(entry.change, rename);
    assert.equal(
        reopened.settle(scope, entry, () => true),
        true,
    );
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), original);
});
