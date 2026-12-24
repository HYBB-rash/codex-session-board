import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { retirement } from "./retirement.js";
import { inventory } from "./retirement-files.js";
import { evidence, oldInstallation, save } from "./retirement-fixture.js";

function run(expected: number, ...args: string[]) {
    const result = spawnSync(process.execPath, [join(__dirname, "retirement.js"), ...args], {
        encoding: "utf8",
    });
    assert.equal(result.status, expected, result.stderr || result.stdout);
    assert.doesNotMatch(
        `${result.stdout}${result.stderr}`,
        /Draft |test-account|test-user|user-file|remote-ssh-lab|retirement-[a-z0-9]{6}\//i,
    );
    return result.stdout ? JSON.parse(result.stdout) : null;
}

test("standalone CLI checks dispatch evidence without transferring data to host journals", (t) => {
    const sample = oldInstallation(t);
    const original = inventory(sample);
    const file = join(sample.root, "plan.json");
    const plan = {
        hostId: sample.hostId,
        home: sample.home,
        board: sample.board,
        archive: sample.archive,
        disconnected: ["remote-ssh-lab"],
    };
    save(file, plan);
    assert.equal(run(2, "inspect", file).clients.length, 1);
    run(1, "seal", file);
    assert.equal(existsSync(sample.archive), false);
    save(file, { ...plan, writersStopped: true, draftsExported: true });
    const { digest } = run(2, "seal", file);
    const directory = join(sample.archive, digest);
    assert.equal(run(2, "verify", directory).digest, digest);
    const proof = join(sample.root, "evidence.json");
    save(proof, evidence(sample, digest));
    const details = join(sample.root, "private.json");
    assert.deepEqual(run(2, "preview", directory, proof, details), {
        digest,
        counts: { confirmed: 1, archived: 1, pending: 1, conflict: 0 },
    });
    assert.equal(statSync(details).mode & 0o777, 0o600);
    const report = JSON.parse(readFileSync(details, "utf8"));
    assert.equal(
        report.decisions.find((entry: { thread?: string }) => entry.thread === sample.thread)?.turn,
        sample.turnId,
    );
    assert.doesNotMatch(JSON.stringify(report), /Draft |priorities|token/);
    run(1, "preview", directory, proof, details);
    for (const folder of [sample.priorities, sample.board, join(directory, "contents")]) {
        const output = join(folder, "preview.json");
        assert.throws(() => retirement(["preview", directory, proof, output]), /分离/);
        assert.equal(existsSync(output), false);
    }
    assert.throws(() => retirement(["apply", directory, proof, "old-token"]), /inspect PLAN/);
    assert.equal(
        run(2, "restore", directory, join(sample.root, "restored")).files,
        run(2, "verify", directory).files,
    );
    assert.deepEqual(inventory(sample), original);
});

test("only retired column preferences are removed after digest confirmation, with no stale overwrite", (t) => {
    const sample = oldInstallation(t);
    const file = join(sample.root, "plan.json");
    save(file, { ...sample, writersStopped: true, draftsExported: true });
    const { digest } = run(0, "seal", file);
    const directory = join(sample.archive, digest);
    const ledger = join(sample.board, "ledger.json");
    const before = readFileSync(ledger, "utf8");
    run(1, "retire-columns", directory, "stale");
    assert.equal(readFileSync(ledger, "utf8"), before);
    const receipt = run(0, "retire-columns", directory, digest);
    assert.equal(receipt.retired, 1);
    const after = JSON.parse(readFileSync(ledger, "utf8"));
    assert.deepEqual(Object.values(after), [
        {
            batches: [],
            columnSorts: { review: { version: 5 } },
            recentReplyColumns: { blocked: true },
        },
    ]);
    assert.deepEqual(run(0, "retire-columns", directory, digest), receipt);
    save(ledger, { ...after, other: { batches: [] } });
    run(1, "retire-columns", directory, digest);
    assert.ok(JSON.parse(readFileSync(ledger, "utf8")).other);
});
