import assert from "node:assert/strict";
import { test } from "node:test";
import { diagnosis } from "../../../scripts/compatibility/signals.mts";

const failure = (name, attrs = {}) =>
    diagnosis({
        status: "blocked",
        steps: [
            { name, status: "failed", ...attrs },
            { name: "cleanup-workspace", status: "failed" },
        ],
    });
test("classify the observed boundary rather than inventing a root cause or authorization", () => {
    const tool = failure("before-candidate-proof");
    assert.equal(tool.stage, "before-candidate-proof");
    assert(tool.hypotheses.includes("acceptance-tool"));
    assert(!tool.hypotheses.includes("product-adapter"));
    const business = diagnosis({
        status: "pending",
        steps: [],
        bindingReplay: { commands: { reference: true, candidate: false } },
    });
    assert.deepEqual(business.hypotheses, ["product-adapter"]);
    assert.equal(failure("mode-evidence").certainty, "unresolved");
    assert(failure("diagnose-regression").hypotheses.includes("official-semantics"));
    assert.equal(failure("before-candidate").certainty, "unresolved");
    assert.equal(failure("corroborate-adapter").certainty, "unresolved");
    assert(!failure("corroborate-adapter").hypotheses.includes("product-adapter"));
    assert.deepEqual(failure("rpm-verification").hypotheses, ["official-identity"]);
    assert.deepEqual(failure("agent-1").hypotheses, ["repair-agent"]);
    assert.deepEqual(failure("baseline-build", { error: { code: "ENOSPC" } }).hypotheses, [
        "infrastructure",
    ]);
    assert.deepEqual(failure("unknown").hypotheses, ["insufficient-evidence"]);
    assert.equal(failure("after-candidate", { exitCode: 143 }).certainty, "unresolved");
    assert.equal(failure("published-zh-candidate", { exitCode: 3 }).certainty, "unresolved");
    assert.equal(
        diagnosis({
            status: "blocked",
            primaryFailure: { step: null },
            steps: [{ name: "cleanup-workspace", status: "failed" }],
        }).stage,
        null,
    );
});
