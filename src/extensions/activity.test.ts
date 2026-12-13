import assert from "node:assert/strict";
import { test } from "node:test";
import { runtimePhase, runtimeState, turnInput } from "./activity.js";
import type { Thread, Turn } from "./desktop/connection.js";

test("runtime evidence only produces supported lifecycle decisions", () => {
    const samples: Array<[Thread["status"], Pick<Turn, "status" | "completedAt">, string]> = [
        [{ type: "active" }, { status: "inProgress" }, "in_progress"],
        [
            { type: "active", activeFlags: ["waitingOnApproval"] },
            { status: "inProgress" },
            "blocked",
        ],
        [
            { type: "active", activeFlags: ["waitingOnUserInput"] },
            { status: "inProgress" },
            "blocked",
        ],
        [{ type: "systemError" }, { status: "inProgress" }, "blocked"],
        [{ type: "idle" }, { status: "failed" }, "blocked"],
        [{ type: "idle" }, { status: "interrupted" }, "blocked"],
        [{ type: "idle" }, { status: "completed", completedAt: 1010 }, "review"],
    ];

    for (const [status, turn, expected] of samples)
        assert.equal(runtimeState(status, turn)?.state, expected);
    for (const [status, turn, expected] of samples) {
        if (turn.status === "interrupted") continue;
        const terminal = status.type === "idle" || status.type === "notLoaded";
        assert.equal(
            runtimePhase(status, {
                id: "round-one",
                ...turn,
                startedAt: 1001,
                items: [],
                ...(terminal ? { completedAt: 1010 } : {}),
            })?.state,
            expected,
        );
    }
    assert.equal(
        runtimePhase(
            { type: "idle" },
            {
                id: "round-one",
                status: "interrupted",
                startedAt: 1001,
                items: [],
            },
            "interrupted",
        )?.state,
        "blocked",
    );
});

test("completed observations remain review without a completion time", () => {
    const turn = {
        id: "round-one",
        status: "completed" as const,
        startedAt: 1001,
        items: [],
    };
    for (const status of [{ type: "idle" as const }, { type: "notLoaded" as const }]) {
        for (const completedAt of [undefined, 0, NaN, Infinity]) {
            const current = completedAt === undefined ? turn : { ...turn, completedAt };
            assert.equal(runtimePhase(status, current)?.state, "review");
            assert.equal(runtimePhase(status, current)?.terminal, true);
        }
        assert.equal(runtimePhase(status, { ...turn, completedAt: 1010 })?.state, "review");
    }
});

test("turn input identity ignores assistant updates and item order", () => {
    const first = { id: "u-1", type: "userMessage" as const };
    const second = { id: "u-2", type: "userMessage" as const };
    const turn = { id: "round-one", status: "inProgress" as const, items: [first, second] };

    assert.equal(
        turnInput(turn),
        turnInput({
            ...turn,
            items: [second, { id: "a-1", type: "agentMessage" as const }, first],
        }),
    );
    assert.equal(turnInput({ ...turn, itemsView: "notLoaded" }), null);
    assert.notEqual(turnInput({ ...turn, items: [first] }), turnInput(turn));
});

test("an unload, idle observer or a timestamp cannot certify an interruption", () => {
    for (const type of ["idle", "notLoaded"])
        for (const completedAt of [null, 1010]) {
            assert.equal(
                runtimePhase(
                    { type },
                    { id: "held", status: "interrupted", completedAt, items: [] },
                ),
                null,
            );
        }
});
