import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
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
import { cloudWorkspaceScope } from "./storage.js";

function persistConfirmation(result: Extract<CloudWriteResult, { status: "confirmed" }>) {
    return result;
}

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
    const [first] = reopened.pending(scope);
    assert(first);
    assert(reopened.settle(scope, first));
    assert.deepEqual(reopened.pending(scope), []);
    await assert.rejects(
        reopened.dispatch(command, allowed, stopped, persistConfirmation),
        /renderer disconnected/,
    );
    assert.equal(reopened.settle(scope, first), false);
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
