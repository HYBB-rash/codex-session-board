import assert from "node:assert/strict";
import { test } from "node:test";
import { historyIssue } from "../i18n/wire/history.js";
import type { Turn } from "./desktop/connection.js";
import { createReplyTimeRead } from "./reply-time.js";

function turn(id: string, status: string, text: string, completedAt?: number): Turn {
    return {
        id,
        status,
        ...(completedAt === undefined ? {} : { completedAt }),
        items: [{ id: "answer", type: "agentMessage", phase: "final_answer", text }],
    };
}

test("recent reply time skips live and blank turns and resumes paging within the budget", async () => {
    const read = createReplyTimeRead();
    const head = turn("live", "inProgress", "正在生成", 50);
    const blank = turn("blank", "completed", " \n", 40);
    const final = turn("final", "completed", "完整回复", 30);
    assert.deepEqual(
        await read((view, cursor) => {
            assert.equal(view, "summary");
            if (cursor === null) return Promise.resolve({ data: [head], nextCursor: "blank" });
            return undefined;
        }),
        { pending: true },
    );
    assert.deepEqual(
        await read((view, cursor) => {
            if (view === "notLoaded") return Promise.resolve({ data: [head], nextCursor: "blank" });
            if (cursor === "blank") return Promise.resolve({ data: [blank], nextCursor: "final" });
            assert.equal(cursor, "final");
            return Promise.resolve({ data: [final], nextCursor: null });
        }),
        { time: 30 },
    );
});

test("a complete reply without a timestamp is missing even if older replies have timestamps", async () => {
    const read = createReplyTimeRead();
    assert.deepEqual(
        await read((_view, cursor) => {
            assert.equal(cursor, null);
            return Promise.resolve({
                data: [turn("final", "completed", "旧回复")],
                nextCursor: "older",
            });
        }),
        { time: null },
    );
});

test("a rollback between history pages invalidates the scan", async () => {
    const read = createReplyTimeRead();
    await assert.rejects(
        read((view, cursor) => {
            if (view === "notLoaded") return Promise.resolve({ data: [], nextCursor: null });
            if (cursor === null)
                return Promise.resolve({
                    data: [turn("live", "inProgress", "")],
                    nextCursor: "prior",
                });
            return Promise.resolve({
                data: [turn("prior", "completed", "已回滚", 10)],
                nextCursor: null,
            });
        }),
        { message: historyIssue.changed },
    );
});
