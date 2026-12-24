import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    statSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { type TestContext, test } from "node:test";
import {
    backup,
    inspectInstallation,
    restore,
    seal,
    summary,
    verifyArchive,
} from "./retirement-archive.js";
import { reconcile } from "./retirement-evidence.js";
import { inventory } from "./retirement-files.js";
import { attachment, evidence, oldInstallation, save } from "./retirement-fixture.js";

function stopped(t: TestContext) {
    return {
        ...oldInstallation(t),
        draftsExported: true,
        writersStopped: true,
        disconnected: ["remote-ssh-lab"],
    };
}

test("read-only inspection distinguishes unknown remote scopes and refuses uncertain cutovers", (t) => {
    const sample = stopped(t);
    assert.equal(inspectInstallation(sample).clients[0]?.status, "pending-connection");
    assert.throws(() => seal({ ...sample, draftsExported: false }));
    assert.throws(() => seal({ ...sample, writersStopped: false }));
    assert.equal(existsSync(sample.archive), false);
    const missing = join(sample.root, "offline");
    assert.throws(() => inspectInstallation({ ...sample, home: missing }));
    mkdirSync(missing);
    const empty = inspectInstallation({ ...sample, home: missing, board: undefined });
    assert.equal(empty.status, "verified-empty");
    assert.equal(empty.clients[0]?.status, "pending-connection");
});

test("a sealed journal can be recovered byte for byte without a live source or a working tree", (t) => {
    const sample = stopped(t);
    const before = inventory(sample);
    const { directory, result } = seal(sample);
    const stats = summary(result, "verified");
    assert.equal(stats.status, "verified");
    assert.equal(stats.blobs, 1);
    assert.equal(seal(sample).directory, directory);
    assert.equal(readdirSync(sample.archive).length, 1);
    assert.equal(statSync(directory).mode & 0o777, 0o700);
    assert.equal(statSync(join(directory, "contents/index.json")).mode & 0o777, 0o600);
    assert.deepEqual(inventory(sample), before);
    assert.equal(readFileSync(join(sample.cwd, "user-file"), "utf8"), "not committed");
    unlinkSync(join(sample.todos, sample.blob));
    const target = join(sample.root, "drill");
    assert.deepEqual(restore(directory, target), stats);
    assert.deepEqual(
        readFileSync(join(target, "snapshot", basename(sample.todos), sample.blob)),
        attachment,
    );
    assert.equal(existsSync(join(target, "snapshot/auth.json")), false);
    assert.equal(existsSync(join(target, "snapshot/worktrees")), false);
    assert.throws(() => restore(directory, target));
    assert.throws(() => restore(directory, join(sample.home, "import")));
});

test("a malformed revision is preserved with a warning and cannot become a successful migration", (t) => {
    const sample = stopped(t);
    const file = `${sample.id}.6.json`;
    writeFileSync(join(sample.todos, file), "bad-json");
    const { result, directory } = seal(sample);
    assert.equal(summary(result, "verified").status, "needs-review");
    assert.throws(() => reconcile(result, evidence(sample, result.digest)), { issue: "damaged" });
    assert.equal(
        readFileSync(join(directory, "contents/snapshot", basename(sample.todos), file), "utf8"),
        "bad-json",
    );
});

test("legacy revisions and migration markers survive isolated restoration without source writes", (t) => {
    const sample = stopped(t);
    save(join(sample.priorities, `todo.${sample.id}.2.json`), {
        operation: randomUUID(),
        version: 2,
        value: null,
    });
    save(join(sample.priorities, `session.${sample.thread}.1.json`), {
        operation: randomUUID(),
        version: 1,
        value: "medium",
    });
    save(join(sample.priorities, "migration-v1.json"), {
        schema: 1,
        scope: sample.scope,
        storeId: sample.priorityStore,
        digest: "a".repeat(64),
        blocked: [sample.thread],
    });
    const before = inventory(sample);
    const { directory } = seal(sample);
    const target = join(sample.root, "isolated");
    assert.equal(restore(directory, target).status, "verified");
    const home = join(target, "snapshot");
    assert.deepEqual(inventory({ ...sample, home, board: join(home, "session-board") }), before);
    assert.deepEqual(inventory(sample), before);
});

test("verification and repeated publication reject damaged or occupied private archives", (t) => {
    const sample = stopped(t);
    const { directory } = seal(sample);
    const file = join(directory, "contents/snapshot", basename(sample.todos), sample.blob);
    writeFileSync(file, "edited");
    assert.throws(() => verifyArchive(directory));
    assert.throws(() => seal(sample));
    assert.ok(readdirSync(sample.archive).some((name) => name.startsWith("failed-")));
    assert.equal(readFileSync(file, "utf8"), "edited");
    assert.deepEqual(readFileSync(join(sample.todos, sample.blob)), attachment);
});

test("a cache mapping without its original host journal cannot be counted as empty", (t) => {
    const sample = stopped(t);
    const missing = join(sample.root, "new-home");
    mkdirSync(missing);
    const result = inspectInstallation({ ...sample, home: missing });
    assert.equal(result.status, "needs-review");
    assert.equal(result.accounts[0]?.status, "needs-review");
    assert.ok(result.problems > 0);
});

test("receipt metadata is protected along with the contents and index", (t) => {
    const { directory } = seal(stopped(t));
    const path = join(directory, "contents/manifest.json");
    const data = JSON.parse(readFileSync(path, "utf8"));
    writeFileSync(path, JSON.stringify({ ...data, createdAt: "altered" }));
    assert.throws(() => verifyArchive(directory));
});

test("online backup is recoverable, stays pending and can never authorize a cutover", (t) => {
    const sample = stopped(t);
    const before = inventory(sample);
    const { directory } = backup(sample);
    const result = verifyArchive(directory);
    assert.equal(result.plan.writersStopped, false);
    assert.equal(result.plan.draftsExported, false);
    const restored = restore(directory, join(sample.root, "separate"));
    assert.equal(restored.status, "needs-review");
    assert.equal(restored.cutover, false);
    assert.deepEqual(before, inventory(sample));
    const account = result.index.accounts[0];
    assert(account);
    assert.throws(
        () =>
            reconcile(result, {
                digest: result.digest,
                scope: account.scope,
                hostId: result.plan.hostId,
                epoch: "live",
                stores: account.stores,
                threads: [],
                writersStopped: true,
                draftsExported: true,
            }),
        { issue: "evidence" },
    );
    assert.notEqual(seal(sample).directory, directory);
});
