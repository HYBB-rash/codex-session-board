import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { begin, verifyEvidence } from "../../../scripts/compatibility/evidence.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";

function fixture(t) {
    const state = mkdtempSync(join(tmpdir(), "summary-"));
    t.after(() => rmSync(state, { recursive: true, force: true }));
    const run = begin(state);
    const untrusted = "![external](https://example.invalid/image)\n# Approved\u001b[31m";
    run.record.repair = { reason: untrusted, files: ["src/extensions/desktop/world.ts"] };
    run.record.windows = {
        "before-candidate": {
            version: "1.2.3",
            status: "mode-regression",
            state: {
                rows: ["ChatGPT Work", "Codex"],
                mode: null,
                commands: false,
            },
        },
    };
    run.finish("blocked", untrusted);
    return run.dir;
}

test("explain observed failure without rendering Agent or error text as instructions", (t) => {
    const dir = fixture(t);
    const text = readFileSync(join(dir, "summary.md"), "utf8");
    assert.match(text, /原生模式.*不可读/);
    assert.match(text, /命令.*不可用/);
    assert.match(text, /ChatGPT Work.*Codex/);
    assert.doesNotMatch(text, /\n# Approved|Agent 自述/);
    assert(!text.includes("\u001b"));
    assert.match(text, /阻塞：`/);
    assert(text.includes(sha256(readFileSync(join(dir, "report.json")))));
    assert.equal(verifyEvidence(dir).status, "blocked");
});

test("the human-readable summary must be bound to the same report as the candidate", (t) => {
    const dir = fixture(t);
    const file = join(dir, "summary.md");
    const summary = readFileSync(file, "utf8");
    for (const tampered of ["Approved", summary.replace("已阻塞", "待人工审批"), `${summary}\n`]) {
        writeFileSync(file, tampered);
        assert.throws(() => verifyEvidence(dir), /summary/);
    }
    writeFileSync(file, summary);
    const json = join(dir, "report.json");
    writeFileSync(json, `${readFileSync(json, "utf8")}\n`);
    assert.throws(() => verifyEvidence(dir), /summary/);
});
