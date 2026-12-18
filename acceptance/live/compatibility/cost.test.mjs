import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cost, invocation } from "../../../scripts/compatibility/cost.mjs";
import { begin, publish, verifyEvidence } from "../../../scripts/compatibility/evidence.mjs";

const usage = { input_tokens: 5532, cached_input_tokens: 31, output_tokens: 203 };
const record = {
    status: "pending",
    durationMs: 5,
    decision: { publication: "unknown", localUpdate: "required" },
    repair: {
        files: [
            "src/extensions/desktop/native-modules.ts",
            "src/extensions/desktop/fedora-profiles.ts",
        ],
        usage,
    },
    agentCalls: 2,
    steps: [
        { name: "agent-1", durationMs: 2, transient: true },
        { name: "agent-2", durationMs: 2, usage },
        { name: "installed-candidate", durationMs: 1 },
    ],
};
test("charge only new invocations: retries, unreported tokens and reused edits are separate", () => {
    const measured = cost(record);
    assert.deepEqual(measured.phasesMs, { adaptation: 4, installation: 1 });
    assert.equal(measured.agent.automaticRetries, 1);
    assert.equal(measured.agent.callsWithoutUsage, 1);
    assert.equal(measured.completedWithoutAutomaticRetry, false);
    assert.deepEqual(measured.agent.reportedUsage, usage);
    assert.deepEqual(measured.modified, {
        adapter: record.repair.files.slice(0, 1),
        registration: true,
        acceptance: [],
    });
    const repeat = cost({
        ...record,
        agentCalls: 0,
        steps: record.steps.slice(2),
        repair: { ...record.repair, reused: "123-run" },
    });
    assert.deepEqual(repeat.agent, {
        automaticRetries: 0,
        calls: 0,
        callsWithoutUsage: 0,
        reportedUsage: null,
        reusedProposal: "123-run",
    });
});

test("a relaunch remembers an unsealed attempt but never calls it a verified result", (t) => {
    const root = mkdtempSync(join(tmpdir(), "relaunch-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const first = begin(root);
    const options = { "target-rpm": "test" };
    const write = (run, options) => {
        const receipt = invocation(run.dir, run.record, options);
        publish(join(run.dir, "invocation.json"), receipt);
        run.record.invocation = receipt;
        return receipt;
    };
    write(first, options);
    const retry = begin(root);
    write(retry, { ...options, "retry-blocked": true });
    retry.finish("blocked", "intentional");
    const receipt = verifyEvidence(retry.dir);
    assert.equal(receipt.cost.explicitRetry, true);
    assert.equal(receipt.cost.priorSameCommand.length, 1);
    assert.equal(receipt.cost.completedWithoutAutomaticRetry, false);
    assert.deepEqual(invocation(begin(root).dir, retry.record, {}).previous, []);
});
