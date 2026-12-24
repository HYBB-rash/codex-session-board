import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { boardDesktopRequest, matchesLocalProjectRoot } from "./main.js";

test("disabling a workspace stops new cloud reads and drafts before App dispatch", async () => {
    let sent = 0;
    const execute = async () => {
        sent++;
    };
    const owner = { kind: "cloud", accountId: "workspace", userId: "user" };
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const disabledCloud = {
        read() {
            throw new Error("此工作区的云端看板已停用");
        },
        change: async () => assert.fail("unexpected cloud mutation"),
    };
    for (const request of [
        { action: "client-directory" },
        { action: "read", id },
        { action: "new", mode: "work", projectId: "g-p-project", pageId: id, generation: id },
    ]) {
        assert.throws(
            () => boardDesktopRequest(execute, { ...owner, ...request }, disabledCloud),
            /云端看板已停用/,
        );
    }
    assert.equal(sent, 0);
    await boardDesktopRequest(execute, { kind: "context" }, disabledCloud);
    assert.equal(sent, 1);
});

test("untrusted callers cannot dispatch sync pages or supply directory checkpoints", () => {
    for (const action of [
        "archive-fact",
        "sync-page",
        "stop-sync",
        "history",
        "directory",
        "projects",
    ]) {
        assert.throws(
            () =>
                boardDesktopRequest(async () => assert.fail(), {
                    kind: "cloud",
                    action,
                    accountId: "workspace",
                    userId: "user",
                    checkpoint: { stage: "projects", rows: [] },
                }),
            /Invalid App/,
        );
    }
});

test("draft projects accept a linked Git worktree only with both sides of the registration", async (t) => {
    const base = await mkdtemp(join(tmpdir(), "enhancer-project-"));
    t.after(() => rm(base, { recursive: true, force: true }));
    const root = join(base, "primary");
    const worktree = join(base, "linked");
    const other = join(base, "other");
    await mkdir(other);
    const git = (...args: string[]) => execFileSync("git", args, { stdio: "pipe" });
    git("init", root);
    git(
        "-C",
        root,
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=p0@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--allow-empty",
        "-m",
        "fixture",
    );
    git("-C", root, "worktree", "add", "--detach", worktree);
    assert.equal(await matchesLocalProjectRoot(worktree, [root]), true);
    assert.equal(await matchesLocalProjectRoot(worktree, [other]), false);
    await writeFile(join(other, ".git"), await readFile(join(worktree, ".git")));
    assert.equal(await matchesLocalProjectRoot(other, [root]), false);
    await writeFile(join(root, ".git", "worktrees", "linked", "commondir"), "../../../..");
    assert.equal(await matchesLocalProjectRoot(worktree, [root]), false);
});
