import assert from "node:assert/strict";
import { test } from "node:test";
import { type DesktopConnection, localHostId } from "../desktop/connection.js";
import {
    readTodoRunOptions,
    rememberUnverifiedSpeed,
    selectedRunModel,
    selectionIssue,
} from "./selection.js";

const connection = { hostId: localHostId, epoch: "initial" };
const root = "/source";
const tree = "/worktrees/checkout";
const directoryConfigs = new Map([
    [root, { model: "sol", service_tier: "priority" }],
    [tree, { model: "base", service_tier: "default" }],
]);
const row = {
    model: "sol",
    displayName: "Sol",
    serviceTiers: [
        { id: "priority", name: "Fast" },
        { id: "ultrafast", name: "Ultrafast" },
    ],
    defaultServiceTier: "priority",
    supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "high" }],
};

function host(requirements: unknown, incomplete = false) {
    return {
        assertCurrent: (current: unknown) => assert.equal(current, connection),
        async request(current: unknown, method: string, params: { cwd?: string; cursor?: string }) {
            assert.equal(current, connection);
            if (method === "config/read")
                return { config: directoryConfigs.get(params.cwd ?? "") ?? { model: "base" } };
            if (method === "configRequirements/read") return requirements;
            assert.equal(method, "model/list");
            return params.cursor
                ? { data: [row], nextCursor: incomplete ? "more" : null }
                : {
                      data: [
                          {
                              ...row,
                              model: "base",
                              serviceTiers: [],
                              defaultServiceTier: "default",
                          },
                          { ...row, model: "secret", hidden: true },
                      ],
                      nextCursor: "more",
                  };
        },
    } as unknown as DesktopConnection;
}

test("host pages, working directory defaults and independent speed policies constrain TODO choices", async () => {
    for (const [fast, ultra, speeds] of [
        [false, false, []],
        [false, true, ["ultrafast"]],
        [true, false, ["default", "priority"]],
        [true, true, ["default", "priority", "ultrafast"]],
    ] as const) {
        const desktop = host({
            supportsIndependentSpeedModes: true,
            requirements: { featureRequirements: { fast_mode: fast, ultrafast_mode: ultra } },
        });
        const options = await readTodoRunOptions(desktop, connection, root);
        assert.deepEqual(
            options.models.map((model) => model.id),
            ["base", "sol"],
        );
        assert.deepEqual(
            selectedRunModel(options, null)?.speeds.map((tier) => tier.id),
            speeds,
        );
        assert.deepEqual(options.defaults, { model: "sol", serviceTier: fast ? "priority" : null });
        const checkout = await readTodoRunOptions(desktop, connection, tree);
        assert.deepEqual(checkout.defaults, {
            model: "base",
            serviceTier: fast ? "default" : null,
        });
        assert.deepEqual(
            selectedRunModel(checkout, null)?.speeds.map((tier) => tier.id),
            fast ? ["default"] : [],
        );
    }
});

test("each model inherits a supported directory speed or its own model default", async () => {
    const desktop = host({ requirements: null });
    const tiers = async (cwd: string) =>
        (await readTodoRunOptions(desktop, connection, cwd)).models.map(
            (model) => model.defaultServiceTier,
        );
    assert.deepEqual(await tiers(root), [null, "priority"]);
    assert.deepEqual(await tiers(tree), ["default", "default"]);
    assert.deepEqual(await tiers("/unconfigured"), ["default", "priority"]);
});

test("incomplete catalogs and unknown or legacy policies permit only verifiable selections", async () => {
    const unknown = await readTodoRunOptions(host({ requirements: "unknown" }), connection, root);
    assert.ok(unknown.warning);
    assert.equal(selectionIssue(unknown, { model: "sol", serviceTier: null }, "high"), null);
    assert.ok(selectionIssue(unknown, { model: "sol", serviceTier: "default" }, "high"));
    assert.ok(selectionIssue(unknown, { model: "sol", serviceTier: null }, "max"));
    const legacy = await readTodoRunOptions(
        host({ requirements: { featureRequirements: { fast_mode: false, ultrafast_mode: true } } }),
        connection,
        root,
    );
    assert.deepEqual(selectedRunModel(legacy, null)?.speeds, []);
    const incomplete = await readTodoRunOptions(
        host({ requirements: null }, true),
        connection,
        root,
    );
    assert.deepEqual(incomplete.models, []);
    assert.ok(incomplete.warning);
    assert.equal(selectionIssue(incomplete, { model: null, serviceTier: null }, null), null);
    assert.ok(selectionIssue(incomplete, { model: "base", serviceTier: null }, null));
});

test("a missing speed field disables explicit speed only for its account and connection", async () => {
    const desktop = host({ requirements: null });
    const speeds = async (scope: string) =>
        (await readTodoRunOptions(desktop, connection, root, scope)).models
            .find((model) => model.id === "sol")
            ?.speeds.map((speed) => speed.id);
    rememberUnverifiedSpeed(desktop, connection, "first", "sol", "priority", false);
    assert.deepEqual(await speeds("first"), ["default", "ultrafast"]);
    rememberUnverifiedSpeed(desktop, connection, "first", "sol", "default", true);
    assert.deepEqual(await speeds("first"), []);
    assert.deepEqual(await speeds("second"), ["default", "priority", "ultrafast"]);
});
