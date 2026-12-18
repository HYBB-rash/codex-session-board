import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, linkSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
    checkout,
    cleanController,
    git,
    head,
    mainRevision,
    matchesSource,
    parseStatus,
    review,
    status,
} from "../../../scripts/compatibility/workspace.mjs";

function repository(t, extra = []) {
    const root = mkdtempSync(join(tmpdir(), "adapter-review-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const source = join(root, "source");
    git(root, "init", source);
    writeFileSync(join(source, ".gitignore"), "ignored\n");
    writeFileSync(join(source, "adapter.ts"), "before\n");
    writeFileSync(join(source, "test.ts"), "expected\n");
    for (const name of extra) writeFileSync(join(source, name), "before\n");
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
    assert.match(patch.toString(), /^index [a-f0-9]{40}\.\.[a-f0-9]{40} 100644$/m);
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

test("actual porcelain paths round trip in byte order including multibyte, spaces and controls", (t) => {
    const paths = ["前端 适配\n层\t.ts", "\uE000.ts", "🍐.ts", ' "odd" .ts'];
    const work = repository(t, paths);
    for (const name of paths) writeFileSync(join(work.dir, name), "changed\n");
    const expected = Object.fromEntries(paths.map((name) => [name, "changed\n"]));
    assert(review(work, expected).length > 0);
    writeFileSync(join(work.dir, "adapter.ts.bak"), "");
    assert.throws(() => review(work, expected));
});

test("exact repair bytes cannot be substituted by the UTF-8 replacement character", (t) => {
    const work = repository(t);
    writeFileSync(join(work.dir, "adapter.ts"), Buffer.from([255, 10]));
    assert.throws(() => review(work, { "adapter.ts": "\ufffd\n" }));
});

test("neither an index change plus another edit nor similar control names are exempt", (t) => {
    const work = repository(t);
    const path = join(work.dir, "adapter.ts");
    writeFileSync(path, "first");
    git(work.dir, "add", "adapter.ts");
    writeFileSync(path, "second");
    assert.throws(() => review(work, { "adapter.ts": "second" }));
    git(work.dir, "restore", "--staged", "adapter.ts");
    writeFileSync(join(work.dir, ".codex-maintenance-trust.json"), "{}");
    assert.throws(() => review(work, { "adapter.ts": "second" }));
});

test("controller eligibility refuses untracked, dirty and hidden source", (t) => {
    const { dir } = repository(t);
    assert(cleanController(dir));
    writeFileSync(join(dir, "ignored"), "ok");
    assert(cleanController(dir));
    writeFileSync(join(dir, "extra"), "no");
    assert(!cleanController(dir));
    rmSync(join(dir, "extra"));
    git(dir, "update-index", "--assume-unchanged", "adapter.ts");
    assert(!cleanController(dir));
    git(dir, "update-index", "--no-assume-unchanged", "adapter.ts");
    writeFileSync(join(dir, "adapter.ts"), "changed");
    assert(!cleanController(dir));
    git(dir, "add", "adapter.ts");
    assert(!cleanController(dir));
});

test("even detached controller evidence expires when the local maintenance baseline moves", (t) => {
    const { dir, commit } = repository(t);
    git(dir, "branch", "main", commit);
    const record = { controller: head(dir), mainAtStart: mainRevision(dir) };
    assert(matchesSource(dir, record));
    git(dir, "switch", "-c", "codex/fixture");
    writeFileSync(join(dir, "new"), "new input");
    git(dir, "add", "new");
    commitFixture(dir);
    const changed = head(dir);
    assert(!matchesSource(dir, record));
    git(dir, "switch", "--detach", commit);
    git(dir, "branch", "-f", "main", changed);
    assert.equal(head(dir), commit);
    assert(!matchesSource(dir, record));
    git(dir, "branch", "-D", "main");
    assert.equal(mainRevision(dir), null);
    assert(!matchesSource(dir, record));
});

test("the unmodified-source path cannot smuggle a repair or suppress an empty patch rejection", async (t) => {
    const { dir, commit } = repository(t);
    const { preparation, snapshotArgument } = await import(
        "../../../scripts/compatibility/origin.mjs"
    );
    const record = {
        baseline: commit,
        controller: commit,
        agentCalls: 0,
        windows: { "before-candidate": { status: "pass" } },
        official: {
            reference: { rpmSha256: "a".repeat(64) },
            candidate: { headerSha256: "b".repeat(64) },
        },
        published: { sha256: "c".repeat(64) },
    };
    const source = preparation(dir, record);
    assert.equal(snapshotArgument({ preparation: source }), "unchanged:" + source.sourceSha256);
    assert.throws(() => preparation(dir, { ...record, repair: { files: [] } }));
    assert.throws(() => preparation(dir, { ...record, agentCalls: 1 }));
    const py = join(process.cwd(), "scripts/compatibility/snapshot.py");
    const invoke = (digest, key = "unchanged") =>
        execFileSync(
            "python3",
            [
                "-IB",
                "-c",
                "import sys,runpy; print(runpy.run_path(sys.argv[1])[sys.argv[2]](*sys.argv[3:])[0])",
                py,
                key,
                commit,
                digest,
                source.taskId,
            ],
            { cwd: dir, encoding: "utf8", stdio: "pipe" },
        ).trim();
    assert.equal(invoke(source.sourceSha256), source.tree);
    assert.throws(() => invoke(source.sourceSha256, "snapshot"));
    assert.throws(() => invoke("e".repeat(64)));
    const file = join(dir, "adapter.ts");
    writeFileSync(file, "unexpected");
    assert.throws(() => invoke(source.sourceSha256));
    git(dir, "add", file);
    assert.throws(() => invoke(source.sourceSha256));
    writeFileSync(file, "before\n");
    assert.throws(() => invoke(source.sourceSha256));
});
