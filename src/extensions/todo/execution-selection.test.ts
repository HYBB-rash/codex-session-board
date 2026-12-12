import assert from "node:assert/strict";
import { test } from "node:test";
import { type DesktopConnection, localHostId } from "../desktop/connection.js";
import type { TodoStore, TodoStoreTarget } from "../session-authority/ports/todo.js";
import { mismatchActual, prepareTodoExecution, startTodoThread } from "./execution.js";
import type { TodoRecord, TodoSettings } from "./types.js";

const current = { connection: { hostId: localHostId, epoch: "first" } } as TodoStoreTarget;
const checkout = "/worktrees/todo/checkout";
const thread = { id: "aabbccdd-0000-4000-9000-000000000000", cwd: checkout, projectId: "project" };
const store = { readAttachments: async () => [] } as unknown as TodoStore;
const todo = {
    target: { projectId: thread.projectId, cwd: "/source" },
    input: { document: { type: "doc" }, attachments: [], text: "test" },
};

function desktop(serviceTier: string | null | undefined) {
    return {
        assertCurrent() {},
        async request(_: unknown, method: string, params: { cwd: string }) {
            if (method === "config/read") {
                assert.equal(params.cwd, checkout);
                return { config: { model: "sol", service_tier: "priority" } };
            }
            if (method === "configRequirements/read") return { requirements: null };
            if (method === "model/list")
                return {
                    nextCursor: null,
                    data: [
                        {
                            model: "sol",
                            serviceTiers: [{ id: "priority", name: "Fast" }],
                            supportedReasoningEfforts: [{ reasoningEffort: "low" }],
                        },
                        {
                            model: "other",
                            serviceTiers: [],
                            supportedReasoningEfforts: [{ reasoningEffort: "high" }],
                        },
                    ],
                };
            assert.equal(method, "thread/start");
            return {
                thread,
                model: "sol",
                reasoningEffort: "medium",
                ...(serviceTier !== undefined && { serviceTier }),
            };
        },
    } as unknown as DesktopConnection;
}

async function prepare(
    settings: Pick<TodoSettings, "mode" | "model" | "serviceTier" | "effort" | "explicitEffort">,
) {
    const input = {
        ...todo.input,
        settings: { permission: { mode: "server-default" }, ...settings },
    };
    return prepareTodoExecution(
        desktop("default"),
        store,
        current,
        { ...todo, input } as unknown as TodoRecord,
        checkout,
    );
}

test("TODO applies explicit standard twice and uses the checked model and editor effort in Plan", async () => {
    const ready = await prepare({
        mode: "plan",
        model: null,
        serviceTier: "default",
        effort: "low",
        explicitEffort: true,
    });
    assert.equal(ready.threadParams.cwd, checkout);
    assert.equal(ready.threadParams.serviceTier, "default");
    assert.equal(Object.hasOwn(ready.threadParams, "model"), false);
    const actual = await startTodoThread(
        desktop("default"),
        current.connection,
        ready.threadParams,
    );
    const turn = ready.turnParams(actual);
    assert.equal(turn.serviceTier, "default");
    assert.ok("collaborationMode" in turn);
    assert.deepEqual(turn.collaborationMode, {
        mode: "plan",
        settings: { model: "sol", reasoning_effort: "low", developer_instructions: null },
    });
});

test("TODO follow omits speed and old inherited effort in both ordinary requests", async () => {
    const ready = await prepare({ mode: "default", model: null, effort: "high" });
    const actual = await startTodoThread(
        desktop(undefined),
        current.connection,
        ready.threadParams,
    );
    const turn = ready.turnParams(actual);
    for (const params of [turn, ready.threadParams]) {
        assert.equal(Object.hasOwn(params, "serviceTier"), false);
        assert.equal(Object.hasOwn(params, "effort"), false);
    }
    const explicit = await prepare({
        mode: "default",
        model: "sol",
        effort: "low",
        serviceTier: "priority",
    });
    assert.equal(explicit.threadParams.allowProviderModelFallback, false);
    const ordinary = explicit.turnParams({
        model: "sol",
        effort: "medium",
        serviceTier: "priority",
    });
    assert.ok("effort" in ordinary);
    assert.equal(ordinary.effort, "low");
    assert.equal(ordinary.serviceTier, "priority");
    await assert.rejects(
        prepare({ mode: "plan", model: "sol", serviceTier: "default", effort: "xhigh" }),
        /推理强度 xhigh/,
    );
});

test("validate the actual host-selected model before sending either kind of first turn", async () => {
    for (const mode of ["default", "plan"] as const) {
        const ready = await prepare({
            mode,
            model: null,
            serviceTier: "default",
            effort: "low",
            explicitEffort: true,
        });
        assert.throws(
            () => ready.turnParams({ model: "other", effort: "high", serviceTier: "default" }),
            (error) => {
                assert.match(String(error), /推理强度 low.*尚未发送/);
                assert.deepEqual(mismatchActual(error), { model: "other", serviceTier: "default" });
                return true;
            },
        );
        assert.throws(
            () => ready.turnParams({ model: null, serviceTier: "default" }),
            /未回报实际模型/,
        );
    }
    const noOverride = await prepare({
        mode: "plan",
        model: null,
        serviceTier: null,
        effort: null,
    });
    assert.throws(
        () => noOverride.turnParams({ model: null, serviceTier: null }),
        /未回报实际模型/,
    );
    const changed = await prepare({
        mode: "default",
        model: null,
        effort: null,
        serviceTier: "priority",
    });
    assert.throws(
        () => changed.turnParams({ model: "other", serviceTier: "priority" }),
        /速度快速.*尚未发送/,
    );
});

test("a mismatched or missing native service tier stops before dispatch and retains only a complete pair", async () => {
    const ready = await prepare({
        mode: "default",
        model: "sol",
        effort: null,
        serviceTier: "default",
    });
    for (const tier of ["priority", null, undefined]) {
        await assert.rejects(
            startTodoThread(desktop(tier), current.connection, ready.threadParams),
            (error) => {
                assert.match(String(error), /首条消息尚未发送/);
                assert.deepEqual(
                    mismatchActual(error),
                    tier ? { model: "sol", serviceTier: tier } : undefined,
                );
                return true;
            },
        );
    }
});

test("native granular approvals are identical at thread and turn start, invalid policies never fall back", async () => {
    const granular = {
        sandbox_approval: false,
        rules: false,
        skill_approval: false,
        request_permissions: true,
        mcp_elicitations: true,
    };
    const run = (approvalPolicy: unknown) =>
        prepareTodoExecution(
            desktop("default"),
            store,
            current,
            {
                ...todo,
                input: {
                    ...todo.input,
                    settings: {
                        mode: "default",
                        model: null,
                        effort: null,
                        permission: { mode: "granular", useOverride: true, approvalPolicy },
                    },
                },
            } as unknown as TodoRecord,
            checkout,
        );
    const ready = await run({ granular });
    assert.deepEqual(ready.threadParams.approvalPolicy, { granular });
    assert.equal(ready.threadParams.sandbox, "workspace-write");
    assert.equal(ready.threadParams.approvalsReviewer, "user");
    const turn = ready.turnParams({ model: "sol", serviceTier: "default" });
    assert.deepEqual(turn.approvalPolicy, { granular });
    assert.ok("sandboxPolicy" in turn);
    assert.equal(turn.sandboxPolicy?.type, "workspaceWrite");
    for (const policy of [
        null,
        "never",
        { granular: { ...granular, rules: 0 } },
        { granular: { ...granular, unknown: true } },
        { granular: { rules: false } },
    ])
        await assert.rejects(run(policy), /细粒度审批/);
});
