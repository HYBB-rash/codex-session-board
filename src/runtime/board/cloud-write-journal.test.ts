import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseCloudWrite } from "../../extensions/desktop/cloud-mutation.js";
import { accountKey, isThreadId } from "../../extensions/desktop/identity.js";
import { cloudWriteJournal } from "./cloud-write-journal.js";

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
    const scope = createHash("sha256").update(accountKey(command)).digest("hex");
    const journal = cloudWriteJournal(directory);
    const stopped = () => Promise.reject(new Error("renderer disconnected"));
    const allowed = () => true;
    await assert.rejects(journal.dispatch(command, allowed, stopped), /renderer disconnected/);
    const reopened = cloudWriteJournal(directory);
    assert.deepEqual(await reopened.dispatch(command, allowed, stopped), { status: "pending" });
    const [first] = reopened.pending(scope) ?? [];
    assert(first);
    reopened.pending(scope, first.receipt);
    assert.deepEqual(reopened.pending(scope), []);
    await assert.rejects(reopened.dispatch(command, allowed, stopped), /renderer disconnected/);
    reopened.pending(scope, first.receipt);
    assert.equal(reopened.pending(scope)?.length, 1);
});
