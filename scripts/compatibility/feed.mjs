import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { privateDirectory } from "./evidence.mjs";
import { fileHash, signingFingerprint } from "./official.mjs";
import { regular } from "./workspace.mjs";

const env = { PATH: "/usr/bin:/bin", LC_ALL: "C" };

export function readFeed(dir, action) {
    const output = execFileSync(
        "/usr/bin/python3",
        [
            "-IB",
            join(import.meta.dirname, "feed.py"),
            join(dir, "feed"),
            signingFingerprint,
            action,
        ],
        { env, encoding: "utf8", timeout: 180000, stdio: ["ignore", "pipe", "pipe"] },
    );
    return JSON.parse(output);
}

function validateFile(file, feed) {
    assert.equal(regular(file).size, feed.size, "signed update length mismatch");
    assert.equal(fileHash(file), feed.sha256, "signed update digest mismatch");
}

export function fetchPackage(root, temp, feed) {
    assert.match(feed.sha256, /^[a-f0-9]{64}$/);
    assert.match(feed.version, /^\d+\.\d+\.\d+$/);
    assert.equal(feed.file, `chatgpt-${feed.version}-1.x86_64.rpm`);
    assert.equal(feed.url, "https://persistent.oaistatic.com/codex-app-prod/linux/rpm/x86_64");
    const folder = privateDirectory(join(privateDirectory(join(root, "packages")), feed.sha256));
    const file = join(folder, feed.file);
    if (!existsSync(file)) {
        const partial = join(temp, "feed.rpm");
        try {
            execFileSync(
                "/usr/bin/curl",
                [
                    "-qfsS",
                    "--proto",
                    "=https",
                    "--max-filesize",
                    String(feed.size),
                    "--max-time",
                    "420",
                    "--connect-timeout",
                    "10",
                    "--output",
                    partial,
                    `${feed.url}/${feed.file}`,
                ],
                { env, timeout: 430000, stdio: "pipe" },
            );
            validateFile(partial, feed);
            execFileSync("/usr/bin/mv", ["--no-copy", "--no-clobber", "-T", "--", partial, file], {
                env,
                timeout: 10000,
                stdio: "pipe",
            });
        } finally {
            rmSync(partial, { force: true });
        }
    }
    validateFile(file, feed);
    return file;
}

export function discover(run, temp) {
    assert.equal(process.platform, "linux");
    assert.equal(process.arch, "x64");
    assert(process.getuid() > 0, "a non-root maintenance user is required");
    const feed = run.step("signed-feed", () => {
        mkdirSync(join(run.dir, "feed"), { mode: 0o700 });
        return readFeed(run.dir, "download");
    });
    run.record.feed = feed;
    run.record.targetFile = run.step("fetch-package", () => fetchPackage(run.root, temp, feed));
}

export function verifyFeed(dir, record) {
    const { feed, official } = record;
    if (!feed) return;
    assert.deepEqual(readFeed(dir, "verify"), feed, "signed update feed changed");
    assert.equal(record.targetFile, join(dir, "../../packages", feed.sha256, feed.file));
    assert.equal(official.candidate.rpmSha256, feed.sha256);
    assert.equal(official.candidate.version, feed.version);
    assert.equal(`${official.candidate.name}.rpm`, feed.file);
    assert.equal(regular(record.targetFile).size, feed.size);
}
