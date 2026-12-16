import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../..", import.meta.url));
function fixture() {
    const directory = mkdtempSync("/tmp/codex-maintenance-");
    mkdirSync(join(directory, ".git"));
    const base = {
        schemaVersion: 1,
        build: { version: "old" },
        records: [],
        roleEvidence: {},
        resources: [],
    };
    const next = { ...base, build: { version: "new" } };
    writeFileSync(join(directory, "old.json"), JSON.stringify(base));
    writeFileSync(join(directory, "new.json"), JSON.stringify(next));
    return { directory, base: join(directory, "old.json"), next: join(directory, "new.json") };
}
test("check reports no static change and never enables bindings", () => {
    const item = fixture();
    const out = join(item.directory, "result.json");
    const result = spawnSync(
        process.execPath,
        [
            "scripts/compatibility-maintenance.mjs",
            "check",
            "--reference-index",
            item.base,
            "--candidate-index",
            item.next,
            "--out",
            out,
        ],
        { cwd: root, encoding: "utf8" },
    );
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const report = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(report.decision, "no-static-change");
    assert.equal(report.automaticallyEnablesBindings, false);
});
