import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { budget, verifyInvocation } from "../../../scripts/compatibility/agent.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";

import { fakeInvocation } from "./invocation-fixture.mjs";

function fixture(t) {
    const folder = mkdtempSync(join(tmpdir(), "receipt-check-"));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    return fakeInvocation(folder);
}

function verify({ folder, task, nonce, receipt, files }) {
    for (const [name, value] of Object.entries(files)) writeFileSync(join(folder, name), value);
    writeFileSync(join(folder, "receipt.json"), JSON.stringify(receipt));
    return verifyInvocation(folder, task, nonce);
}

test("reconcile invocation evidence offline without accessing the historical CLI", (t) => {
    const data = fixture(t);
    const proof = verify(data);
    assert.deepEqual(proof.answer, data.answer);
    assert.deepEqual(proof.receipt, data.receipt);
    assert.equal(proof.thread, data.thread);
    assert.equal(proof.usage.input_tokens, 10);
});

for (const [name, change] of Object.entries({
    synthetic: ({ task }) => {
        task.inputs = { kind: "synthetic", budget };
    },
    nonce: (data) => {
        data.nonce = randomUUID();
    },
    executable: ({ receipt }) => {
        receipt.executable.file = "codex";
    },
    version: ({ receipt }) => {
        receipt.executable.version = "unknown";
    },
    digest: ({ receipt }) => {
        receipt.executable.sha256 = "";
    },
    budget: ({ receipt }) => {
        receipt.budget.bytes++;
    },
    arguments: ({ receipt }) => receipt.args.push("--skip-git-repo-check"),
    sandbox: ({ receipt }) => {
        receipt.args[receipt.args.indexOf("read-only")] = "workspace-write";
    },
    "missing executable": ({ receipt }) => Reflect.deleteProperty(receipt, "executable"),
    "missing signal": ({ receipt }) => Reflect.deleteProperty(receipt, "signal"),
    duration: ({ receipt }) => {
        receipt.durationMs = null;
    },
    "schema substitution": ({ files }) => {
        files["schema.json"] = "{}";
    },
    "changed instructions even with matching receipt": ({ files, receipt }) => {
        files["request.txt"] = `different\n${files["request.txt"]}`;
        receipt.requestSha256 = sha256(files["request.txt"]);
    },
    "changed stderr": ({ files }) => {
        files["stderr.log"] = "warning";
    },
    "reconnection with matching receipt": ({ files, receipt }) => {
        files["stderr.log"] = "Reconnecting...";
        receipt.stderrSha256 = sha256(files["stderr.log"]);
    },
    events: ({ files }) => {
        files["events.jsonl"] += "\n";
    },
    "invalid UTF-8": ({ files }) => {
        files["events.jsonl"] = Buffer.from([255]);
    },
    "missing events": ({ files }) => Reflect.deleteProperty(files, "events.jsonl"),
}))
    test(`refuse incomplete invocation: ${name}`, (t) => {
        const data = fixture(t);
        change(data);
        assert.throws(() => verify(data));
    });
