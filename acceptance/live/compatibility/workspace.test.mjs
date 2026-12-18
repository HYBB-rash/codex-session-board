import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, linkSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
    checkout,
    git,
    head,
    parseStatus,
    review,
    status,
} from "../../../scripts/compatibility/workspace.mjs";

function repository(t) {
    const root = mkdtempSync(join(tmpdir(), "adapter-review-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const source = join(root, "source");
    git(root, "init", source);
    writeFileSync(join(source, ".gitignore"), "ignored\n");
    writeFileSync(join(source, "adapter.ts"), "before\n");
    writeFileSync(join(source, "test.ts"), "expected\n");
    git(source, "add", ".");
    commitFixture(source);
    return checkout(source, join(root, "work"), head(source));
}

function commitFixture(cwd) {
    execFileSync(
        "git",
        [
            "-c",
            "user.name=fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "commit",
            "--quiet",
            "-m",
            "fixture",
        ],
        {
            cwd,
            env: {
                PATH: "/usr/bin:/bin",
                GIT_CONFIG_GLOBAL: "/dev/null",
                GIT_CONFIG_NOSYSTEM: "1",
            },
        },
    );
}

test("preserve leading spaces in porcelain and consume both NUL-separated rename paths", () => {
    assert.deepEqual(parseStatus(Buffer.from(" M src/菜单.ts\0R  a b\0 old\nname\0?? stray\0")), [
        { status: " M", path: "src/菜单.ts" },
        { status: "R ", path: "a b", from: " old\nname" },
        { status: "??", path: "stray" },
    ]);
    for (const data of ["R  incomplete\0", " M missing terminator", "?? \0"])
        assert.throws(() => parseStatus(Buffer.from(data)));
});

test("only the reviewed content of existing, unlinked, unstaged files crosses to a fresh checkout", (t) => {
    const work = repository(t);
    const name = join(work.dir, "adapter.ts");
    writeFileSync(name, "repaired\n");
    const allowed = { "adapter.ts": "repaired\n" };
    const patch = review(work, allowed);
    assert.match(patch.toString(), /\+repaired/);
    const clean = checkout(work.dir, join(work.dir, "..", "verification"), work.commit);
    const file = join(work.dir, "..", "patch");
    writeFileSync(file, patch);
    git(clean.dir, "apply", "--check", file);
    git(clean.dir, "apply", file);
    assert.deepEqual(review(clean, allowed), patch);
    appendFileSync(name, "other\n");
    assert.throws(() => review(work, allowed));
});

const attacks = {
    staged: (d) => git(d, "add", "adapter.ts"),
    rename: (d) => git(d, "mv", "test.ts", "destination\nname"),
    deletion: (_d, p) => rmSync(p),
    symlink: (_d, p) => {
        rmSync(p);
        symlinkSync("test.ts", p);
    },
    hardlink: (d, p) => linkSync(p, join(d, "..", "linked")),
    ignored: (d) => writeFileSync(join(d, "ignored"), ""),
    stale: (d) => writeFileSync(join(d, ".codex-maintenance-result.json"), "{}"),
    untracked: (d) => writeFileSync(join(d, "task.json.bak"), ""),
    tests: (d) => appendFileSync(join(d, "test.ts"), "weaken"),
    commit: (d) => {
        git(d, "add", ".");
        commitFixture(d);
    },
    restored: (d) => {
        const base = head(d);
        git(d, "add", ".");
        commitFixture(d);
        git(d, "reset", "--mixed", base);
    },
    hidden: (d) => {
        git(d, "update-index", "--skip-worktree", "test.ts");
        writeFileSync(join(d, "test.ts"), "hidden");
    },
};

for (const [name, attack] of Object.entries(attacks)) {
    test(`reject ${name} even when an adapter edit looks valid`, (t) => {
        const work = repository(t);
        const file = join(work.dir, "adapter.ts");
        writeFileSync(file, "after");
        attack(work.dir, file);
        if (name === "rename") assert(status(work.dir).some((x) => x.from === "test.ts"));
        assert.throws(() => review(work, { "adapter.ts": "after" }));
    });
}
