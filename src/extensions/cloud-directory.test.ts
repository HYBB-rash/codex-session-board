import assert from "node:assert/strict";
import { test } from "node:test";
import {
    type CloudDirectoryReader,
    cloudHistoryWindow,
    readCloudDirectory,
} from "./cloud-directory.js";

const chat = "00000000-0000-4000-8000-000000000001";
const work = "00000000-0000-4000-8000-000000000002";
const projectId = "g-p-00000000000000000000000000000001";
const active = { id: chat, title: "Chat", is_archived: false };
const archived = {
    id: work,
    title: "Work",
    is_archived: true,
    conversation_origin: "tpp",
    gizmo_id: "g-syntheticGPT",
};

function reader(overrides: Partial<CloudDirectoryReader> = {}): CloudDirectoryReader {
    return {
        async history(archive) {
            return { offset: 0, limit: 100, total: 1, items: [archive ? archived : active] };
        },
        async projects() {
            return [{ id: projectId, title: "Project" }];
        },
        async projectPage() {
            return { items: [active], cursor: null };
        },
        current() {},
        ...overrides,
    };
}

test("the same App conversation from history and a project produces one card", async () => {
    const directory = await readCloudDirectory(reader());
    assert.deepEqual(directory.issues, []);
    assert.deepEqual(directory.conflicts, []);
    assert.deepEqual(
        directory.conversations.map(({ id, projectId, archived, origin }) => ({
            id,
            projectId,
            archived,
            origin,
        })),
        [
            { id: chat, projectId, archived: false, origin: null },
            { id: work, projectId: null, archived: true, origin: "tpp" },
        ],
    );
});

test("a conflicting archive row cannot return through a project entry", async () => {
    const directory = await readCloudDirectory(
        reader({
            async history(archive) {
                return {
                    offset: 0,
                    limit: 100,
                    total: 1,
                    items: [{ ...active, is_archived: archive }],
                };
            },
        }),
    );
    assert.deepEqual(directory.conflicts, [chat]);
    assert.deepEqual(directory.conversations, []);
});

test("incomplete history does not discard verified archives or project rows", async () => {
    const directory = await readCloudDirectory(
        reader({
            async history(archive) {
                return archive
                    ? { offset: 0, limit: 100, total: 1, items: [archived] }
                    : { offset: 0, limit: 100, total: 2, items: [active] };
            },
        }),
    );
    assert.match(directory.issues[0] ?? "", /活动会话.*分页不完整/);
    assert.deepEqual(
        directory.conversations.map(({ id }) => id),
        [work, chat],
    );
});

test("a later history page can fail without discarding validated active or archived rows", async () => {
    const directory = await readCloudDirectory(
        reader({
            async history(archive, offset) {
                if (offset > 0) throw new Error("page unavailable");
                return { offset, limit: 1, total: 2, items: [archive ? archived : active] };
            },
            async projects() {
                return [];
            },
        }),
    );
    assert.deepEqual(
        directory.conversations.map(({ id }) => id),
        [chat, work],
    );
    assert.deepEqual(directory.issues, [
        "活动会话：page unavailable",
        "归档会话：page unavailable",
    ]);
});

test("a rate-limited directory returns validated pages without reading other stages", async () => {
    const pages: number[] = [];
    const directory = await readCloudDirectory(
        reader({
            async history(archive, offset) {
                assert.equal(archive, false);
                pages.push(offset);
                if (offset > 0) throw new Error("429 Too many requests");
                return { offset, limit: 1, total: 2, items: [active] };
            },
            async projects() {
                assert.fail("the project request ignored the rate limit");
            },
        }),
    );
    assert.deepEqual(pages, [0, 1]);
    assert.equal(directory.rateLimited, true);
    assert.deepEqual(
        directory.conversations.map(({ id }) => id),
        [chat],
    );
});

for (const shifted of [false, true]) {
    test(`an interrupted archive resumes only if its boundary is unchanged (${shifted})`, async () => {
        const third = { ...archived, id: "00000000-0000-4000-8000-000000000003" };
        const added = { ...archived, id: "00000000-0000-4000-8000-000000000004" };
        const entries = [archived, third, added];
        const offsets: number[] = [];
        let recovering = false;
        const app = reader({
            async history(archive, offset) {
                if (!archive) {
                    assert.equal(recovering, false);
                    return { offset, limit: 1, total: 1, items: [active] };
                }
                offsets.push(offset);
                if (!recovering && offset === 2) throw new Error("HTTP 429");
                return {
                    offset,
                    limit: 1,
                    total: entries.length,
                    items: entries.slice(offset, offset + 1),
                };
            },
        });

        const limited = await readCloudDirectory(app);
        assert.equal(limited.checkpoint?.stage, "archived");
        assert.deepEqual(offsets, [0, 1, 2]);
        offsets.length = 0;
        recovering = true;
        if (shifted) entries.splice(0, entries.length, added, archived, third);
        const recovered = await readCloudDirectory(app, limited.checkpoint);
        assert.deepEqual(offsets, shifted ? [1, 0, 1, 2] : [1, 2]);
        assert.deepEqual(recovered.issues, []);
        assert.deepEqual(
            recovered.conversations.map(({ id }) => id),
            [chat, ...entries.map(({ id }) => id)],
        );
    });
}

test("an interrupted project directory retains both finished history lists", async () => {
    let recovering = false;
    let historyReads = 0;
    const app = reader({
        async history(archive) {
            historyReads++;
            return { offset: 0, limit: 1, total: 1, items: [archive ? archived : active] };
        },
        async projects() {
            if (!recovering) throw new Error("HTTP 429");
            return [{ id: projectId, title: "Project" }];
        },
    });
    const limited = await readCloudDirectory(app);
    assert.equal(limited.checkpoint?.stage, "projects");
    recovering = true;
    const recovered = await readCloudDirectory(app, limited.checkpoint);
    assert.equal(historyReads, 2);
    assert.deepEqual(recovered.issues, []);
    assert.deepEqual(
        recovered.conversations.map(({ projectId }) => projectId),
        [projectId, null],
    );
});

test("a page with a repeated ID is quarantined while unaffected history and project prefixes survive", async () => {
    const second = "00000000-0000-4000-8000-000000000003";
    const unknown = "00000000-0000-4000-8000-000000000004";
    const projectOnly = "00000000-0000-4000-8000-000000000005";
    const directory = await readCloudDirectory(
        reader({
            async history(archive, offset) {
                if (archive) return { offset, limit: 2, total: 1, items: [archived] };
                const fresh = { ...active, id: offset > 0 ? unknown : second };
                return { offset, limit: 2, total: 4, items: [fresh, active] };
            },
            async projectPage(_, cursor) {
                return cursor === null
                    ? { items: [{ ...active, id: projectOnly }], cursor: "next" }
                    : { items: [{ ...active, id: unknown }], cursor: "next" };
            },
        }),
    );
    assert.deepEqual(directory.conflicts, [chat]);
    assert.deepEqual(
        directory.conversations.map(({ id }) => id),
        [second, work, projectOnly],
    );
    assert.equal(directory.conversations.at(-1)?.projectId, projectId);
    assert.match(directory.issues[0] ?? "", /活动会话.*重复/);
    assert.match(directory.issues[1] ?? "", /Project.*游标未推进/);
});

test("App history totals can grow until reaching the final page", async () => {
    const offsets: number[] = [];
    const directory = await readCloudDirectory(
        reader({
            async history(archive, offset) {
                if (!archive) return { offset, limit: 2, total: 1, items: [active] };
                offsets.push(offset);
                const item = (index: number) => ({
                    ...archived,
                    id: `00000000-0000-4000-8010-${String(index).padStart(12, "0")}`,
                });
                return offset < 4
                    ? {
                          offset,
                          limit: 2,
                          total: offset + 3,
                          items: [item(offset), item(offset + 1)],
                      }
                    : { offset, limit: 2, total: 5, items: [item(4)] };
            },
        }),
    );
    assert.deepEqual(offsets, [0, 2, 4]);
    assert.deepEqual(directory.issues, []);
    assert.equal(directory.conversations.filter(({ archived }) => archived).length, 5);
});

test("a rolling history read restarts when the history shrinks past the requested page", () => {
    const page = { offset: 100, limit: 100, total: 99, items: [] };
    assert.deepEqual(cloudHistoryWindow(page, true, 100), { rows: [], nextOffset: null });
    assert.throws(() => cloudHistoryWindow({ ...page, total: 101 }, true, 100), /分页不完整/);
    assert.throws(
        () => cloudHistoryWindow({ offset: 0, limit: 100, total: 1, items: [active] }, true, 0),
        /归档状态冲突/,
    );
});
