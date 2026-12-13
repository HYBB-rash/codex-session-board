import assert from "node:assert/strict";
import { test } from "node:test";
import type { BoardSession } from "./session";
import { groupSessionColumns } from "./sorting";

const sample = [
    ["Z", 20, "high"],
    ["A", 20, "high"],
    ["B", 10, "high"],
    ["C", 15, "medium"],
    ["D", 5, "low"],
    ["E", 60, undefined],
] as const;
const ids = (cards: { id: string }[]) => cards.map(({ id }) => id).join(" ");

function sessions(state: string | null): BoardSession[] {
    return sample.map(([id, updatedAt, priority]) => ({
        id,
        title: id,
        state,
        createdAt: updatedAt,
        updatedAt: 100 - updatedAt,
        priority,
        version: 0,
        inputVersion: 0,
        sectionVersion: null,
        note: "",
    }));
}

test("priority sorting preserves the time direction and tie rules for every group", () => {
    const snapshot = {
        states: { review: "待审阅", in_progress: "进行中" },
        columnSorts: { in_progress: { direction: "asc", field: "updated_at", version: 0 } },
    } as const;
    const cards = [...sessions("review"), ...sessions("in_progress"), ...sessions(null)];
    const order = (enabled: boolean) => {
        const { columns, unplaced } = groupSessionColumns(snapshot, cards, enabled);
        return [...columns.map(({ sessions }) => ids(sessions)), ids(unplaced)];
    };
    assert.deepEqual(order(true), ["A Z B C D E", "B A Z C D E", "A Z B C D E"]);
    assert.deepEqual(order(false), ["E A Z C B D", "D B C A Z E", "E A Z C B D"]);
});

test("opening a card cannot change its created order in either direction", () => {
    const cards = sessions("review");
    const [older] = cards;
    assert.ok(older);
    for (const id of ["ssh:older", "local:older"]) cards.push({ ...older, id, createdAt: null });
    for (const direction of ["asc", "desc"] as const) {
        const snapshot = {
            states: { review: "待审阅" },
            columnSorts: { review: { field: "updated_at", direction, version: 3 } },
        } as const;
        const sort = () => groupSessionColumns(snapshot, cards).columns[0];
        const before = sort();
        assert.ok(before);
        assert.deepEqual(before.preference, { field: "created_at", direction, version: 3 });
        assert.equal(ids(before.sessions.slice(-2)), "local:older ssh:older");
        older.updatedAt += 1000;
        assert.deepEqual(
            sort()?.sessions.map(({ id }) => id),
            before.sessions.map(({ id }) => id),
        );
    }
});

test("old lifecycle and retired column names cannot become session columns", () => {
    const states = { unknown: "待判断", review: "待审阅", completed: "已完成", todo: "TODO" };
    const { columns } = groupSessionColumns({ states }, sessions("review"));
    assert.deepEqual(
        columns.map(({ state }) => state),
        ["review"],
    );
});

test("only the same client visit can reuse a previously confirmed reply time", () => {
    const snapshot = {
        states: { review: "待审阅" },
        recentReplySort: true,
        columnSorts: { review: { field: "recent_reply_at", direction: "desc", version: 1 } },
    } as const;
    const [sample] = sessions("review");
    assert.ok(sample);
    const cache = new Map();
    const sort = (card: BoardSession) =>
        groupSessionColumns(snapshot, [card], false, cache).columns[0];
    const old = { ...sample, accessId: "before", hostId: "remote-ssh:fixture" };
    assert.equal(sort({ ...old, recentReplyAt: 200 })?.effectiveField, "recent_reply_at");
    assert.equal(sort(old)?.sessions[0]?.recentReplyAt, 200);
    const replacement = sort({ ...old, accessId: "replacement" });
    assert.equal(replacement?.effectiveField, "created_at");
    assert.equal(replacement?.sessions[0]?.recentReplyAt, undefined);
});
