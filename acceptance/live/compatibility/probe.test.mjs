import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { head } from "../../../scripts/compatibility/workspace.mjs";

const cli = "scripts/compatibility-maintenance.mjs";
test("an external task and a pre-existing workspace never grant repair access", () => {
    const result = spawnSync(process.execPath, [
        cli,
        "repair",
        "--workspace",
        ".",
        "--task",
        "external.json",
    ]);
    assert.notEqual(result.status, 0);
});

test("a failed CLI cannot fall back to old answers, even with an apparent successful edit", (t) => {
    const state = mkdtempSync(join(tmpdir(), "repair guard-"));
    t.after(() => rmSync(state, { force: true, recursive: true }));
    const run = () =>
        spawnSync(process.execPath, [cli, "repair", "--probe", "--state-dir", state], {
            encoding: "utf8",
            env: { ...process.env, PATH: `${state}:/usr/bin:/bin` },
            timeout: 10000,
        });
    if (
        spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).stdout.trim() !==
        process.cwd()
    ) {
        assert.notEqual(run().status, 0);
        return;
    }
    const stale = join(state, ".codex-maintenance-result.json");
    writeFileSync(stale, '{"outcome":"edited","reason":"stale"}');
    for (const [fault, script] of Object.entries({
        exited: "exit 1",
        malformed: "echo non-json",
        missing: "exit 0",
        timeout: "exit 124",
        overload: "echo server_overloaded >&2; exit 1",
        reconnect: `echo '{"type":"error","message":"Reconnecting... 1/5"}'; exit 0`,
    })) {
        writeFileSync(join(state, "codex"), `#!/bin/sh\ncat >/dev/null\n${script}\n`, {
            mode: 0o700,
        });
        const result = run();
        assert.equal(result.status, 2, result.stderr);
        const record = JSON.parse(readFileSync(result.stdout.trim(), "utf8"));
        assert.equal(record.status, "blocked", fault);
        assert.equal(record.baseline, head(process.cwd()));
        assert(!record.repair);
        assert.equal(
            record.agentCalls,
            ["timeout", "overload", "reconnect"].includes(fault) ? 2 : 1,
        );
        assert.equal(record.releaseReady, false);
    }
    assert.equal(readFileSync(stale, "utf8"), '{"outcome":"edited","reason":"stale"}');
});
