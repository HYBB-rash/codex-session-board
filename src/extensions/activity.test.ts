import assert from "node:assert/strict";
import { test } from "node:test";
import { getLocale, setLocale } from "../i18n/core.js";
import { activityDiagnostics } from "../i18n/issues/activity.js";
import { legacyInterruption, runtimePhase, runtimeState, turnInput } from "./activity.js";
import type { Thread, Turn } from "./desktop/connection.js";
import { canUseHostPhase, observeHostPhase } from "./lifecycle.js";
import type { CardRecord } from "./session-record.js";

test("historical interruptions use the stored evidence, independently of the display locale", (t) => {
    const initial = getLocale();
    t.after(() => setLocale(initial));
    const live = () =>
        runtimePhase(
            { type: "idle" },
            { id: "prior", status: "interrupted", items: [] },
            "interrupted",
        );
    const phase = live();
    assert.ok(phase);
    assert.equal(legacyInterruption(phase), false);
    const { termination: _, ...previous } = phase;
    const historical = {
        ...previous,
        key: JSON.stringify(["prior", "blocked", []]),
        reason: "本轮执行已中断，原因尚未核实。",
    };
    setLocale("en-US");
    assert.equal(legacyInterruption(historical), true);
    const label = new Map(activityDiagnostics).get(historical.reason);
    assert.ok(label);
    const english = label();
    assert.ok(english.includes("interrupted"));
    assert.equal(legacyInterruption({ ...historical, reason: english }), false);
    setLocale("zh-CN");
    assert.equal(label(), historical.reason);
    assert.equal(legacyInterruption(historical), true);
    assert.deepEqual(live(), phase);
});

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

test("repair evidence cannot override a concurrent decision, a pending operation or a new branch", () => {
    const turn = {
        id: "original",
        status: "completed" as const,
        items: [{ type: "userMessage", id: "first" }],
    };
    const input = turnInput(turn);
    const completed = runtimePhase({ type: "idle" }, turn);
    assert(input && completed);
    const proof = { ...completed, correction: { input, version: 7 } };
    const key = JSON.stringify([turn.id, "blocked", []]);
    const record: CardRecord = {
        version: 7,
        note: "keep",
        inputVersion: 6,
        inputKey: input,
        phaseKey: key,
        execution: {
            key,
            turnId: turn.id,
            state: "blocked",
            terminal: true,
            at: 5,
            reason: "本轮执行已中断，原因尚未核实。",
        },
    };
    const order = [turn.id];
    assert(canUseHostPhase(proof, record, order));
    for (const change of [
        { version: 8 },
        { inputKey: "other" },
        { pendingPhaseKey: "pending" },
        { phaseKey: "different" },
        { manualTurnId: "newer" },
    ]) {
        const current = { ...record, ...change };
        assert.equal(observeHostPhase(current, proof, order), undefined, JSON.stringify(change));
    }
    for (const branch of [["later", turn.id], [turn.id, turn.id], ["unrelated"]])
        assert.equal(observeHostPhase(record, proof, branch), undefined);
    const interrupted = runtimePhase(
        { type: "idle" },
        { ...turn, status: "interrupted" },
        "interrupted",
    );
    assert(interrupted);
    assert.equal(observeHostPhase({ ...record, execution: interrupted }, proof, order), undefined);
});
