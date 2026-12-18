import assert from "node:assert/strict";
import { test } from "node:test";
import { gateScope, verifyGateScope } from "../../../scripts/compatibility/gate-scope.mjs";

const scope = gateScope();
const fill = (names, value) => Object.fromEntries(names.map((name) => [name, value]));

function gate() {
    return {
        releaseReady: false,
        errors: [],
        archiveErrors: {},
        automated: fill(scope.automated, "pass"),
        archives: Object.fromEntries(
            scope.installations.map(({ platform }) => [
                platform,
                { deliveryChecks: fill(scope.delivery, "") },
            ]),
        ),
        checks: Object.entries(scope.checks).map(([id, platforms]) => ({
            id,
            status: "pending",
            live: fill(platforms, { status: "pending" }),
        })),
        installations: scope.installations.map(({ mode, platform, assertions }) => ({
            mode,
            platform,
            status: "pending",
            assertions: assertions.map((assertion, i) => ({
                index: i + 1,
                assertion,
                status: "pending",
            })),
        })),
    };
}

test("use the controller's gate inventory, not an assertion count supplied by the candidate", () => {
    const report = gate();
    assert(scope.automated.includes("gate-tests"));
    assert(scope.delivery.every((name) => scope.automated.includes(name)));
    assert(Object.keys(scope.checks).length && scope.installations.length === 3);
    verifyGateScope(report);
    for (const mutate of [
        (g) => delete g.automated["gate-tests"],
        (g) => {
            delete g.automated["gate-tests"];
            g.automated.replacement = "pass";
        },
        (g) => delete g.archives["linux-x86_64"].deliveryChecks[scope.delivery[0]],
        (g) => g.checks.pop(),
        (g) => (g.checks[0] = g.checks[1]),
        (g) => (g.checks[0].live = {}),
        (g) => g.installations[0].assertions.pop(),
        (g) => (g.installations[0].assertions[0].assertion = "not required"),
        (g) => (g.installations[0].assertions[0].status = "pass"),
    ]) {
        const partial = structuredClone(report);
        mutate(partial);
        assert.throws(() => verifyGateScope(partial));
    }
});
