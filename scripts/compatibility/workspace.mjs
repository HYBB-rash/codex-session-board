import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

export function sha256(bytes) {
    return createHash("sha256").update(bytes).digest("hex");
}

export function git(cwd, ...args) {
    return execFileSync("git", ["--no-replace-objects", "-c", "core.fsmonitor=false", ...args], {
        cwd,
        env: {
            PATH: "/usr/bin:/bin",
            LC_ALL: "C",
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_CONFIG_GLOBAL: "/dev/null",
        },
        timeout: 60_000,
        maxBuffer: 8 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
    });
}

function line(dir, ...args) {
    return git(dir, ...args)
        .toString()
        .replace(/\n$/, "");
}

export function head(dir) {
    return line(dir, "rev-parse", "--verify", "HEAD^{commit}");
}

export function cleanController(dir) {
    const changed = git(
        dir,
        "status",
        "--porcelain=v1",
        "-z",
        "--untracked-files=normal",
        "--ignore-submodules=none",
    );
    const hidden = git(dir, "ls-files", "-v", "-z")
        .toString()
        .split("\0")
        .some((line) => line && !line.startsWith("H "));
    return !changed.length && !hidden;
}

export function parseStatus(bytes) {
    if (!bytes.length) return [];
    const fields = new TextDecoder("utf-8", { fatal: true }).decode(bytes).split("\0");
    assert.equal(fields.pop(), "", "incomplete git status");
    const entries = [];
    for (let i = 0; i < fields.length; i++) {
        const field = fields[i];
        assert(field.length > 3 && field[2] === " ", "invalid git status");
        const status = field.slice(0, 2);
        const path = field.slice(3);
        if (/[RC]/.test(status)) {
            const from = fields[++i];
            assert(from, "incomplete rename");
            entries.push({ status, path, from });
        } else entries.push({ status, path });
    }
    return entries;
}

export function status(dir) {
    return parseStatus(
        git(
            dir,
            "status",
            "--porcelain=v1",
            "-z",
            "--untracked-files=all",
            "--ignored=matching",
            "--ignore-submodules=none",
        ),
    );
}

function identity(dir, commit) {
    assert.equal(realpathSync(dir), dir);
    const metadata = join(dir, ".git");
    assert(lstatSync(metadata).isDirectory());
    assert.equal(line(dir, "rev-parse", "--show-toplevel"), dir);
    assert.equal(line(dir, "rev-parse", "--absolute-git-dir"), metadata);
    assert.equal(head(dir), commit, "unexpected commit");
    assert.equal(readFileSync(join(metadata, "HEAD"), "utf8"), `${commit}\n`);
    assert.equal(line(dir, "remote"), "");
    assert.equal(line(dir, "for-each-ref"), "");
    assert.equal(line(dir, "rev-parse", "--is-shallow-repository"), "true");
    git(dir, "diff-index", "--cached", "--quiet", commit, "--");
    return {
        index: sha256(git(dir, "ls-files", "-v", "-s", "-z")),
        history: sha256(readFileSync(join(metadata, "logs/HEAD"))),
        config: sha256(readFileSync(join(metadata, "config"))),
    };
}

export function checkout(source, dir, commit) {
    assert.match(commit, /^[a-f0-9]{40}$/);
    git(
        source,
        "clone",
        "--no-local",
        "--no-tags",
        "--depth=1",
        `--revision=${commit}`,
        "--",
        source,
        dir,
    );
    git(dir, "remote", "remove", "origin");
    const initial = identity(dir, commit);
    assert.deepEqual(status(dir), []);
    return { dir, commit, initial };
}

export function regular(path) {
    assert.equal(realpathSync(path), path);
    const file = lstatSync(path);
    assert(file.isFile() && file.nlink === 1, "not an independent regular file");
    return file;
}

export function review({ dir, commit, initial }, expected) {
    assert.deepEqual(identity(dir, commit), initial, "repository identity changed");
    const changes = status(dir);
    assert.deepEqual(
        changes,
        Object.keys(expected)
            .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
            .map((path) => ({ status: " M", path })),
        "only exact unstaged adapter edits are permitted",
    );
    for (const { path } of changes) {
        const file = join(dir, path);
        const info = regular(file);
        assert(info.size < 256 * 1024 && !(info.mode & 0o7111));
        assert.equal(typeof expected[path], "string");
        assert(
            readFileSync(file).equals(Buffer.from(expected[path])),
            "unreviewed adapter content",
        );
    }
    const patch = git(
        dir,
        "diff",
        "--binary",
        "--full-index",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        commit,
        "--",
    );
    assert.equal(patch.length > 0, changes.length > 0);
    assert(patch.length <= 32 * 1024, "patch budget exceeded");
    return patch;
}

export function mainRevision(dir) {
    const ref = line(dir, "for-each-ref", "--format=%(objectname)", "refs/heads/main");
    if (!ref) return null;
    assert.match(ref, /^[a-f0-9]{40}$/);
    return ref;
}

export function matchesSource(dir, { controller, mainAtStart }) {
    return head(dir) === controller && mainRevision(dir) === mainAtStart && cleanController(dir);
}
