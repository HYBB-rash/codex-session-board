import assert from "node:assert/strict";
import { test } from "node:test";
import { coverage, verifyCoverage } from "../../../scripts/compatibility/coverage.mjs";

function fixture() {
    const proposed = { status: "launcher-blocked" };
    const variant = {
        access: proposed,
        rpm: { version: "26.3.5" },
        origins: [{ kind: "retained", sha256: "a".repeat(64) }],
    };
    const sides = ["reference", "candidate", "rpm-26-3-5"];
    const record = {
        status: "pending",
        decision: { reviewEligible: true },
        access: { reference: { status: "admitted" }, candidate: proposed },
        official: { reference: { version: "26.3.3" }, candidate: { version: "26.3.9" } },
        variants: { "rpm-26-3-5": variant },
        windows: Object.fromEntries(
            ["before", "after", "installed"].flatMap((phase) =>
                sides.map((side) => [`${phase}-${side}`, { status: "pass" }]),
            ),
        ),
    };
    record.coverage = coverage(record);
    return record;
}
test("supplemental registration remains a new proposal, never an inherited approval", () => {
    const report = fixture();
    verifyCoverage(report);
    assert.deepEqual(
        report.coverage.map((x) => x.registration),
        ["in-source", "pending", "pending"],
    );
    report.decision.reviewEligible = false;
    assert.throws(() => verifyCoverage(report));
    assert.equal(coverage(report)[1].registration, "experiment-only");
    report.status = "blocked";
    assert.equal(coverage(report)[1].registration, "not-granted");
});
test("a working target and a plausible summary cannot hide an older regression", () => {
    for (const key of ["installed-reference", "after-rpm-26-3-5", "installed-rpm-26-3-5"]) {
        const report = fixture();
        report.windows[key].status = "menu-regression";
        assert.throws(() => verifyCoverage(report), /coverage/);
        report.coverage = coverage(report);
        assert.throws(() => verifyCoverage(report), /unverified/);
    }
});
