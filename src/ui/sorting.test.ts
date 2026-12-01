import assert from "node:assert/strict";
import { test } from "node:test";
import type { BoardSession } from "./session";
import { groupByPriority, groupSessionColumns } from "./sorting";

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
        updatedAt,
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
        const { columns, unplaced } = groupSessionColumns(snapshot, cards, true, enabled);
        return [...columns.map(({ sessions }) => ids(sessions)), ids(unplaced)];
    };
    assert.deepEqual(order(true), ["A Z B C D E", "B A Z C D E", "A Z B C D E"]);
    assert.deepEqual(order(false), ["E A Z C B D", "D B C A Z E", "E A Z C B D"]);
    const todoOrder = () => sessions(null).sort((left, right) => right.updatedAt - left.updatedAt);
    assert.equal(ids(groupByPriority(todoOrder(), true)), "Z A B C D E");
    assert.equal(ids(groupByPriority(todoOrder(), false)), "E Z A C B D");
});
