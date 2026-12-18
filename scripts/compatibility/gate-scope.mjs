import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

export function gateScope() {
    return JSON.parse(
        execFileSync("python3", ["-I", "-B", join(import.meta.dirname, "gate-scope.py")], {
            encoding: "utf8",
            timeout: 10000,
        }),
    );
}

export function verifyGateScope(gate) {
    const scope = gateScope();
    assert.deepEqual(
        Object.keys(gate.automated).sort(),
        scope.automated,
        "automated checks changed",
    );
    for (const archive of Object.values(gate.archives))
        assert.deepEqual(
            Object.keys(archive.deliveryChecks).sort(),
            scope.delivery,
            "archive checks changed",
        );
    assert.deepEqual(
        gate.checks.map((c) => c.id).sort(),
        Object.keys(scope.checks).sort(),
        "field checks changed",
    );
    for (const { id, live } of gate.checks) {
        assert.deepEqual(
            Object.keys(live).sort(),
            scope.checks[id],
            `live platforms changed: ${id}`,
        );
        assert(Object.values(live).every((x) => x.status === "pending"));
    }
    for (const { mode, platform, assertions } of scope.installations) {
        const required = gate.installations.filter(
            (row) => row.mode === mode && row.platform === platform,
        );
        assert.equal(required.length, 1);
        assert.deepEqual(
            required[0].assertions.map(({ index, assertion, status }) => ({
                index,
                assertion,
                status,
            })),
            assertions.map((assertion, i) => ({ index: i + 1, assertion, status: "pending" })),
            `installation checks changed: ${platform}`,
        );
    }
}
