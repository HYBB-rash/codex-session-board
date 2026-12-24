import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudIssue } from "../../i18n/wire/cloud.js";
import { type HistoryPageRequest, readHistoryBatch } from "./cloud-history.js";

const owner = { accountId: "workspace", userId: "user" };
const item = {
    id: crypto.randomUUID(),
    title: "History",
    is_archived: false,
    conversation_origin: "tpp",
    mapping: "private",
    update_time: 20,
};
const active = { kind: "history", archived: false, offset: 0 } as const;
function read(page: HistoryPageRequest, value: unknown, paths: string[] = []) {
    return readHistoryBatch(
        page,
        owner,
        {
            async safeGet(path, input) {
                paths.push(path);
                assert.deepEqual(input.expectedIdentity, owner);
                assert.equal(input.signal.aborted, false);
                return value;
            },
        },
        () => {},
        new AbortController().signal,
    );
}

test("explicit history scans request only directory metadata and advance by server pages", async () => {
    const paths: string[] = [];
    const batch = await read(active, { items: [item, item], offset: 0, limit: 2, total: 4 }, paths);
    assert.equal(batch.rows.length, 1);
    assert.equal(batch.next, 2);
    assert.ok(!JSON.stringify(batch).includes("private"));
    await read(
        { ...active, archived: true },
        { items: [{ ...item, is_archived: true }], offset: 0, limit: 1, total: 1 },
        paths,
    );
    const project = { id: "g-p-abc", display: { name: "Project" } };
    const projects = await read(
        { kind: "projects", cursor: null },
        { items: [{ gizmo: { gizmo: project } }], cursor: "page2" },
        paths,
    );
    assert.deepEqual(projects.projects, [{ id: project.id, title: "Project" }]);
    const nested = await read(
        { kind: "project", projectId: project.id, cursor: null },
        { items: [item], cursor: null },
        paths,
    );
    assert.equal(nested.rows[0]?.projectId, project.id);
    assert.deepEqual(paths, [
        "/conversations",
        "/conversations",
        "/gizmos/snorlax/sidebar",
        "/gizmos/{gizmo_id}/conversations",
    ]);
});

test("incomplete or foreign history and nonadvancing cursors cannot claim completion", async () => {
    const page = { items: [item], offset: 0, limit: 2, total: 1 };
    for (const invalid of [
        { ...page, total: 5 },
        { ...page, offset: 1 },
        { ...page, items: [{ ...item, workspace_id: "other" }] },
    ])
        await assert.rejects(read(active, invalid));
    await assert.rejects(read({ kind: "projects", cursor: "same" }, { items: [], cursor: "same" }));
    const conflict = await read(active, {
        ...page,
        total: 2,
        items: [item, { ...item, gizmo_id: "g-p-other" }],
    });
    assert.deepEqual(conflict.conflicts, [item.id]);
    assert.deepEqual(conflict.rows, []);
});

test("only positive scoped deletion or access revocation withdraws a known identity", async () => {
    for (const marker of [{ is_deleted: true }, { is_accessible: false }]) {
        const batch = await read(active, {
            items: [{ ...item, ...marker }],
            offset: 0,
            limit: 1,
            total: 1,
        });
        assert.deepEqual(batch.rows, []);
        assert.deepEqual(batch.withdrawn, [item.id]);
        assert.equal(JSON.stringify(batch).includes(item.title), false);
    }
    const skipped = await read(active, {
        items: [{ ...item, is_temporary_chat: true }],
        offset: 0,
        limit: 1,
        total: 1,
    });
    assert.equal(skipped.withdrawn, undefined);
});

test("only an explicit Work origin can enter a history or project page", async () => {
    const { conversation_origin: _origin, ...unknown } = item;
    const invalid = [null, "", "other"].map((conversation_origin) => ({
        ...item,
        id: crypto.randomUUID(),
        conversation_origin,
    }));
    const work = { ...item, id: crypto.randomUUID() };
    const items = [unknown, work, ...invalid];
    for (const page of [
        active,
        { kind: "project", projectId: "g-p-selected", cursor: null },
    ] as const) {
        const result = await read(page, {
            items,
            offset: 0,
            limit: items.length,
            total: items.length,
            cursor: null,
        });
        assert.deepEqual(
            result.rows.map(({ id, origin }) => [id, origin]),
            [[work.id, "tpp"]],
        );
        assert.equal(result.skipped, items.length - 1);
    }
});

for (const position of [0, 13, 26]) {
    test(`row ${position + 1} cannot block the other 26 conversations or change pagination`, async () => {
        const normal = Array.from({ length: 27 }, () => ({ ...item, id: crypto.randomUUID() }));
        for (const bad of [
            { id: "bad" },
            { conversation_origin: null },
            { conversation_origin: "other" },
            { is_archived: true },
            { is_archived: null },
            { gizmo_id: "bad" },
            { id: null, is_accessible: false },
        ]) {
            const items = normal.map((entry, i) => (i === position ? { ...entry, ...bad } : entry));
            const batch = await read(active, { items, offset: 0, limit: 27, total: 28 });
            assert.equal(batch.next, 27);
            assert.deepEqual(
                batch.rows.map((row) => row.id),
                normal.filter((_, i) => i !== position).map((row) => row.id),
            );
            assert.equal(batch.skipped + batch.conflicts.length, 1);
            assert.equal(batch.withdrawn, undefined);
        }
        const foreign = normal.map((row, i) =>
            i === position ? { ...row, workspace_id: "foreign", id: null } : row,
        );
        await assert.rejects(read(active, { items: foreign, offset: 0, limit: 27, total: 28 }), {
            message: cloudIssue.directoryWorkspace,
        });
    });
}

test("quarantine blocks same-id duplicates and unrelated project summaries still recover", async () => {
    for (const items of [
        [item, { ...item, is_archived: true }],
        [{ ...item, is_archived: true }, item],
    ]) {
        const batch = await read(active, { items, offset: 0, limit: 2, total: 2 });
        assert.deepEqual(batch.conflicts, [item.id]);
        assert.deepEqual(batch.rows, []);
    }
    const valid = { gizmo: { gizmo: { id: "g-p-ok" } } };
    const result = await read(
        { kind: "projects", cursor: null },
        { items: [null, valid, valid], cursor: "second" },
    );
    assert.equal(result.next, "second");
    assert.equal(result.projects.length, 1);
    assert.equal(result.skipped, 2);
    const nested = await read(
        { kind: "project", projectId: "g-p-ok", cursor: null },
        {
            items: [
                { ...item, gizmo_id: "g-p-other" },
                { ...item, id: crypto.randomUUID() },
            ],
            cursor: null,
        },
    );
    assert.deepEqual(nested.conflicts, [item.id]);
    assert.equal(nested.rows.length, 1);
});

test("missing project names remain distinct from an identical user-supplied title", async () => {
    const project = (id: string, name?: string) => ({
        gizmo: { gizmo: { id, display: { name } } },
    });
    const batch = await read(
        { kind: "projects", cursor: null },
        {
            items: [project("g-p-one", "  "), project("g-p-two", "未命名项目")],
            cursor: null,
        },
    );
    assert.deepEqual(batch.projects, [
        { id: "g-p-one", title: "未命名项目", titleMissing: true },
        { id: "g-p-two", title: "未命名项目" },
    ]);
});
