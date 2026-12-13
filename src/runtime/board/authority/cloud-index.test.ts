import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cloudConversation } from "../../../extensions/cloud-directory.js";
import { cloudCatalogueStore } from "./cloud-catalog-store.js";

const row = cloudConversation({
    id: crypto.randomUUID(),
    title: "old",
    is_archived: false,
    update_time: 10,
});
const scope = "a".repeat(64);

test("directory batches preserve legacy and missing identities without replaying execution or crossing origins", (t) => {
    const root = mkdtempSync(join(tmpdir(), "index-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const store = cloudCatalogueStore(root);
    const projects = [{ id: "g-p-abc", title: "Old project" }];
    store.saveSnapshot(scope, { conversations: [row], projects, checkedAt: 1 });
    const other = {
        ...row,
        id: cloudConversation({ id: crypto.randomUUID(), is_archived: false }).id,
        origin: "tpp",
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
    reopened.merge(scope, {
        conversations: [{ ...row, origin: "tpp" }],
        projects: [],
        checkedAt: 5,
    });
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
    assert.throws(() => store.merge(scope, batch), /损坏/);
    assert.equal(readFileSync(file, "utf8"), "{");
    store.merge("b".repeat(64), batch);
    assert.equal(store.snapshot("b".repeat(64))?.conversations.length, 1);
});
