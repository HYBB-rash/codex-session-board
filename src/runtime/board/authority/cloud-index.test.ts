import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cloudConversation } from "../../../extensions/cloud-directory.js";
import { addClientRow } from "../../../extensions/desktop/cloud-client-catalog.js";
import { cloudIssue } from "../../../i18n/wire/cloud.js";
import { cloudCatalogueStore } from "./cloud-catalog-store.js";

const workRow = () =>
    cloudConversation({
        id: crypto.randomUUID(),
        title: "old",
        conversation_origin: "tpp",
        is_archived: false,
        update_time: 10,
    });
const row = workRow();
const scope = "a".repeat(64);

function conflictingDirectory(checkedAt: number) {
    const batch = {
        rows: new Map([[row.id, row]]),
        conflicts: new Set<typeof row.id>(),
    };
    addClientRow(batch, { ...row, origin: "unsupported" });
    return {
        checkedAt,
        conversations: [...batch.rows.values()],
        conflicts: [...batch.conflicts],
        projects: [],
    };
}

test("directory batches preserve legacy and missing identities without replaying execution or crossing origins", (t) => {
    const root = mkdtempSync(join(tmpdir(), "index-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const store = cloudCatalogueStore(root);
    const projects = [{ id: "g-p-abc", title: "Old project" }];
    store.merge(scope, { conversations: [row], projects, checkedAt: 1 });
    const other = {
        ...workRow(),
        running: true,
        recordEvidence: { id: "secret", at: 1, since: 1 },
    };
    store.merge(scope, { conversations: [other], projects: [], checkedAt: 2 });
    const reopened = cloudCatalogueStore(root);
    const cached = reopened.snapshot(scope);
    assert.equal(cached?.conversations.length, 2);
    assert.deepEqual(cached?.projects, projects);
    assert.equal(cached?.conversations[1]?.running, undefined);
    assert.ok(
        !readFileSync(join(root, "cloud-catalogues", `${scope}.json`), "utf8").includes("secret"),
    );
    assert.equal(reopened.snapshot("b".repeat(64)), null);
    reopened.merge(scope, {
        conversations: [{ ...row, title: "new", updatedAt: 50 }],
        projects: [],
        checkedAt: 3,
    });
    reopened.merge(scope, { conversations: [row], projects: [], checkedAt: 4 });
    assert.equal(reopened.snapshot(scope)?.conversations[0]?.title, "new");
    assert.deepEqual(reopened.snapshot(scope)?.conflicts ?? [], []);
    const mismatched = { ...row, origin: "unsupported" };
    assert.throws(
        () => reopened.merge(scope, { conversations: [mismatched], projects: [], checkedAt: 5 }),
        { message: cloudIssue.originEvidence },
    );
    reopened.merge(scope, conflictingDirectory(5));
    assert.deepEqual(reopened.snapshot(scope)?.conflicts, [row.id]);
    reopened.merge(scope, {
        conversations: [{ ...row, archived: true, updatedAt: 60 }],
        projects: [],
        checkedAt: 6,
    });
    assert.equal(reopened.snapshot(scope)?.conversations[0]?.archived, true);
    assert.deepEqual(reopened.snapshot(scope)?.conflicts ?? [], []);
});

test("a damaged installation catalog cannot be silently replaced by a partial passive observation", (t) => {
    const root = mkdtempSync(join(tmpdir(), "index-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const store = cloudCatalogueStore(root);
    const batch = { conversations: [row], checkedAt: 1, projects: [] };
    store.merge(scope, batch);
    const file = join(root, "cloud-catalogues", `${scope}.json`);
    writeFileSync(file, "{");
    assert.throws(() => store.merge(scope, batch), { message: cloudIssue.damagedCatalog });
    assert.equal(readFileSync(file, "utf8"), "{");
    store.merge("b".repeat(64), batch);
    assert.equal(store.snapshot("b".repeat(64))?.conversations.length, 1);
});

test("unbound installation rows survive neighboring writes without attaching to Work by ID alone", (t) => {
    const root = mkdtempSync(join(tmpdir(), "unbound-index-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const store = cloudCatalogueStore(root);
    store.merge(scope, { conversations: [row], checkedAt: 1, projects: [] });
    const file = join(root, "cloud-catalogues", `${scope}.json`);
    const previous = JSON.parse(readFileSync(file, "utf8"));
    const [legacy] = previous.conversations;
    delete legacy.origin;
    legacy.extra = "historical owner only";
    previous.confirmedAt = { [row.id]: 1 };
    writeFileSync(file, JSON.stringify(previous));
    const loaded = store.snapshot(scope);
    assert.deepEqual(loaded?.conversations, []);
    assert.deepEqual(loaded?.conflicts, [row.id]);
    assert(!JSON.stringify(loaded).includes(legacy.extra));
    assert.equal(readFileSync(file, "utf8"), JSON.stringify(previous));
    const sibling = cloudConversation({
        id: crypto.randomUUID(),
        conversation_origin: "tpp",
        is_archived: false,
    });
    store.merge(scope, { conversations: [sibling, row], checkedAt: 2, projects: [] }, true);
    const fresh = cloudCatalogueStore(root).snapshot(scope);
    assert.deepEqual(fresh?.conversations, [sibling]);
    assert.deepEqual(fresh?.conflicts, [row.id]);
    const saved = JSON.parse(readFileSync(file, "utf8"));
    assert.deepEqual(
        saved.conversations.filter(({ id }: { id: string }) => id === row.id),
        [legacy],
    );
    assert.equal(saved.confirmedAt[row.id], 1);
});

test("archive receipts and observations never cross a Work origin conflict for the same identifier", (t) => {
    const root = mkdtempSync(join(tmpdir(), "mixed-index-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const store = cloudCatalogueStore(root);
    const archived = { ...row, archived: true };
    const change = { kind: "archive", archived: true, updatedAt: 10 } as const;
    assert(store.confirm(scope, row.id, archived, change)?.archiveConfirmedAt);
    const prior = store.snapshot(scope);
    assert.throws(
        () =>
            store.confirm(scope, row.id, { id: row.id, title: row.title, archived: true }, change),
        { message: cloudIssue.originEvidence },
    );
    assert.deepEqual(store.snapshot(scope), prior);
    const opposite = { ...archived, origin: "unsupported" };
    assert(store.includeArchiveConfirmation(scope)(archived).archiveConfirmedAt);
    assert.equal(
        store.includeArchiveConfirmation("b".repeat(64))(archived).archiveConfirmedAt,
        undefined,
    );
    assert.equal(store.includeArchiveConfirmation(scope)(opposite).archiveConfirmedAt, undefined);
    const observe = store.observe(scope, row.id);
    assert(observe);
    assert.throws(() => observe(opposite), { message: cloudIssue.originEvidence });
    assert.throws(() => store.confirm(scope, row.id, opposite, change), {
        message: cloudIssue.originEvidence,
    });
    assert.deepEqual(store.snapshot(scope), prior);
    store.merge(scope, conflictingDirectory(Date.now() + 1));
    const blocked = store.snapshot(scope);
    assert.deepEqual(blocked?.conflicts, [row.id]);
    assert.equal(store.includeArchiveConfirmation(scope)(archived).archiveConfirmedAt, undefined);
    const pending = store.observe(scope, row.id);
    assert(pending);
    pending({ ...archived, title: "Wrong owner" });
    assert.equal(store.confirm(scope, row.id, opposite, change), undefined);
    assert.equal(store.confirm(scope, row.id, archived, change), undefined);
    assert.deepEqual(store.snapshot(scope), blocked);
});

test("catalog restarts retain only explicit missing-title markers and preserve user renames", (t) => {
    const root = mkdtempSync(join(tmpdir(), "index-title-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const store = cloudCatalogueStore(root);
    const fromClient = (title?: string) =>
        cloudConversation({
            id: crypto.randomUUID(),
            title,
            conversation_origin: "tpp",
            is_archived: false,
            update_time: 10,
        });
    const missing = fromClient("  ");
    const named = fromClient("未命名会话");
    assert.equal(missing.title, named.title);
    const projects = [
        { id: "g-p-one", title: "未命名项目", titleMissing: true as const },
        { id: "g-p-two", title: "未命名项目" },
    ];
    store.merge(scope, { checkedAt: 1, conversations: [missing, named], projects });
    const reopened = cloudCatalogueStore(root);
    const saved = reopened.snapshot(scope);
    assert.deepEqual(saved?.conversations, [{ ...missing, titleMissing: true }, named]);
    assert.deepEqual(saved?.projects, projects);
    const renamed = { ...named, id: missing.id, updatedAt: 11 };
    reopened.merge(scope, { checkedAt: 2, conversations: [renamed], projects: [] });
    assert.deepEqual(reopened.snapshot(scope)?.conversations, [renamed, named]);
});

test("a title placeholder never conflicts with an identical literal title from another source", () => {
    const missing = cloudConversation({
        id: row.id,
        conversation_origin: "tpp",
        is_archived: false,
    });
    const named = cloudConversation({
        id: row.id,
        title: missing.title,
        conversation_origin: "tpp",
        is_archived: false,
    });
    for (const [before, after] of [
        [missing, named],
        [named, missing],
    ] as const) {
        const target = { rows: new Map([[row.id, before]]), conflicts: new Set<typeof row.id>() };
        addClientRow(target, after);
        assert.equal(target.conflicts.size, 0);
        assert.equal(target.rows.get(row.id)?.titleMissing, undefined);
    }
});
