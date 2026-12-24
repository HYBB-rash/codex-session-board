import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { cloudConversation } from "../../../extensions/cloud-directory.js";
import type {
    HistoryBatch,
    HistoryPageRequest,
} from "../../../extensions/desktop/cloud-history.js";
import { cloudIssue, cloudSyncSummary } from "../../../i18n/wire/cloud.js";
import { cloudCatalogueStore } from "./cloud-catalog-store.js";
import { createHistorySync } from "./cloud-history-sync.js";

function fixture(t: TestContext) {
    const dir = mkdtempSync(join(tmpdir(), "sync-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const catalogue = cloudCatalogueStore(dir);
    const scope = "b".repeat(64);
    const reopen = () => createHistorySync(dir, catalogue);
    return { dir, scope, reopen, catalogue };
}
const one = cloudConversation({
    id: crypto.randomUUID(),
    is_archived: false,
    title: "Work",
    conversation_origin: "tpp",
});
const two = cloudConversation({
    conversation_origin: "tpp",
    id: crypto.randomUUID(),
    is_archived: false,
    title: "Work",
});
const empty: HistoryBatch = { rows: [], projects: [], next: null, conflicts: [], skipped: 0 };
test("sync checkpoints survive throttling, overlap and restart across history, archive and project pages", async (t) => {
    const { scope, reopen, catalogue } = fixture(t);
    const first = reopen();
    const pages: HistoryPageRequest[] = [];
    let count = 0;
    const access = {
        current() {},
        stop() {},
        async read(page: HistoryPageRequest) {
            pages.push(page);
            if (count++ === 0) return { ...empty, rows: [one], next: 1 };
            if (count === 2) throw Error("429");
            if (page.kind === "history" && !page.archived) return { ...empty, rows: [two, one] };
            if (page.kind === "projects")
                return { ...empty, projects: [{ id: "g-p-one", title: "one" }] };
            if (page.kind === "project")
                return { ...empty, rows: [{ ...two, projectId: page.projectId }] };
            return empty;
        },
    };
    await first.run(scope, "start", access);
    assert.equal(first.progress(scope)?.message, cloudIssue.syncThrottled);
    assert.equal(catalogue.snapshot(scope)?.conversations.length, 1);
    const next = reopen();
    assert.equal(next.progress(scope)?.state, "paused");
    await next.run(scope, "resume", access);
    assert.deepEqual(pages[1], pages[2]);
    assert.equal(next.progress(scope)?.count, 2);
    assert.equal(next.progress(scope)?.requests, 6);
    assert.equal(catalogue.snapshot(scope)?.conversations[1]?.projectId, "g-p-one");
    assert.equal(next.progress("a".repeat(64)), undefined);
});
for (const action of ["cancel", "switch"])
    test(`${action} rejects a late history page`, async (t) => {
        const { scope, reopen, catalogue } = fixture(t);
        const sync = reopen();
        let active = true;
        let release!: (page: HistoryBatch) => void;
        const held = new Promise<HistoryBatch>((resolve) => {
            release = resolve;
        });
        const pending = sync.run(scope, "start", {
            current() {
                if (!active) throw Error(cloudIssue.workspaceChanged);
            },
            stop() {},
            read: () => held,
        });
        if (action === "cancel") sync.stop(scope);
        else active = false;
        release({ ...empty, rows: [one] });
        await pending;
        assert.equal(catalogue.snapshot(scope), null);
        assert.equal(sync.progress(scope)?.state, "paused");
    });
test("a looping project cursor suspends the scan without claiming completion", async (t) => {
    const { scope, reopen } = fixture(t);
    const sync = reopen();
    await sync.run(scope, "start", {
        current() {},
        stop() {},
        async read(page) {
            return page.kind === "projects"
                ? { ...empty, next: page.cursor === "one" ? "two" : "one" }
                : empty;
        },
    });
    assert.equal(sync.progress(scope)?.state, "paused");
    assert.equal(sync.progress(scope)?.message, cloudIssue.cursorRepeated);
});

test("growth, failures during a project and reordered pages keep prior verified batches and deduplicate on resync", async (t) => {
    const { scope, catalogue, reopen } = fixture(t);
    const order: HistoryPageRequest[] = [];
    let fail = true;
    const access = {
        current() {},
        stop() {},
        async read(page: HistoryPageRequest) {
            order.push(page);
            if (page.kind === "history") {
                if (page.archived) return { ...empty, rows: [{ ...two, archived: true }] };
                return page.offset === 0
                    ? { ...empty, rows: [one], next: 1 }
                    : { ...empty, rows: [one] };
            }
            if (page.kind === "projects")
                return { ...empty, projects: [{ id: "g-p-a", title: "Example" }] };
            if (fail) throw Error("timeout");
            return { ...empty, rows: [{ ...one, projectId: page.projectId }] };
        },
    };
    const first = reopen();
    await first.run(scope, "start", access);
    assert.equal(first.progress(scope)?.state, "paused");
    assert.equal(catalogue.snapshot(scope)?.conversations.length, 2);
    fail = false;
    const resumed = reopen();
    await resumed.run(scope, "resume", access);
    assert.equal(order.length, 6);
    assert.equal(order[5]?.kind, "project");
    assert.equal(resumed.progress(scope)?.message, cloudSyncSummary(true, 0));
    await resumed.run(scope, "start", access);
    assert.equal(catalogue.snapshot(scope)?.conversations.length, 2);
    assert.equal(catalogue.snapshot(scope)?.conversations[0]?.projectId, "g-p-a");
    assert.equal(catalogue.snapshot(scope)?.conversations[1]?.archived, true);
});

test("one workspace scan owns the checkpoint while other workspaces remain independent", async (t) => {
    const { scope, reopen } = fixture(t);
    let release!: (value: HistoryBatch) => void;
    const held = new Promise<HistoryBatch>((resolve) => {
        release = resolve;
    });
    const first = reopen();
    const access = { current() {}, stop() {}, read: () => held };
    const pending = first.run(scope, "start", access);
    assert.throws(() => reopen().run(scope, "start", access), {
        message: cloudIssue.syncElsewhere,
    });
    assert.equal(reopen().progress(scope)?.state, "running");
    first.stop(scope);
    release(empty);
    await pending;
    assert.equal(first.progress(scope)?.state, "paused");
});

test("explicit withdrawals outlive restarts and stale passive rows until a fresh scoped listing restores access", async (t) => {
    const { scope, catalogue, reopen } = fixture(t);
    const visible = { checkedAt: 1, conversations: [one, two], projects: [] };
    catalogue.merge(scope, visible);
    const access = {
        current() {},
        stop() {},
        async read(page: HistoryPageRequest) {
            return page.kind === "history" && !page.archived
                ? { ...empty, withdrawn: [one.id] }
                : empty;
        },
    };
    await reopen().run(scope, "start", access);
    catalogue.merge(scope, { ...visible, checkedAt: Date.now() + 1 });
    const saved = catalogue.snapshot(scope);
    assert.deepEqual(saved?.withdrawn, [one.id]);
    assert.deepEqual(saved?.conversations, [two]);
    assert.equal(
        catalogue.confirm(scope, one.id, one, {
            kind: "rename",
            title: one.title,
            previousTitle: "old",
        }),
        undefined,
    );
    catalogue.merge(scope, { ...visible, checkedAt: Date.now() + 2 }, true);
    assert.equal(catalogue.snapshot(scope)?.withdrawn, undefined);
    assert.equal(catalogue.snapshot(scope)?.conversations.length, 2);
});

test("a damaged checkpoint does not block directory access and can be replaced only by explicit restart", async (t) => {
    const { dir, scope, reopen, catalogue } = fixture(t);
    const sync = reopen();
    const access = {
        current() {},
        stop() {},
        async read() {
            return { ...empty, rows: [one] };
        },
    };
    await sync.run(scope, "start", access);
    const folder = join(dir, "history-sync");
    writeFileSync(join(folder, `${scope}.json`), "{");
    assert.equal(sync.progress(scope)?.message, cloudIssue.checkpoint);
    assert.throws(() => sync.run(scope, "resume", access), { message: cloudIssue.checkpoint });
    assert.deepEqual(catalogue.snapshot(scope)?.conversations, [one]);
    await sync.run(scope, "start", access);
    assert.equal(sync.progress(scope)?.state, "read");
    assert.ok(readdirSync(folder).some((name) => name.includes("damaged")));
});

test("an external message containing catalog keywords does not become checkpoint text", async (t) => {
    const { scope, reopen } = fixture(t);
    const session = reopen();
    const detail = "目录 private external content";
    await session.run(scope, "start", {
        current() {},
        stop() {},
        async read() {
            throw new Error(detail);
        },
    });
    const checkpoint = reopen().progress(scope);
    assert.equal(checkpoint?.state, "paused");
    assert.equal(checkpoint?.message, cloudIssue.syncFailed);
});
