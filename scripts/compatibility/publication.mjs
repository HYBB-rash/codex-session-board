import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { supplemental } from "./decision.mts";
import { fileHash } from "./official.mjs";
import { expectedBuild } from "./qualification.mjs";
import { isolatedAdmission } from "./rpm-namespace.mjs";
import { regular } from "./workspace.mjs";

export function publication(options) {
    const path = options["published-archive"];
    const sha256 = options["published-sha256"];
    if (path === undefined && sha256 === undefined) return;
    assert(
        path && sha256,
        "provide both --published-archive and an independent --published-sha256",
    );
    assert.match(sha256, /^[a-f0-9]{64}$/);
    return { archive: resolve(path), sha256, provenance: "maintainer-attested-publication" };
}

export function loadPublished({ archive, sha256 }, official, temp) {
    const pinned = publication({ "published-archive": archive, "published-sha256": sha256 });
    assert(pinned && pinned.archive === archive);
    assert.match(
        archive,
        /\/session-board-\d+\.\d+\.\d+-linux-x86_64\.tar\.gz$/,
        "not a stable publication",
    );
    assert(
        !["candidate.json", "release-gate.json"].some((file) =>
            existsSync(join(dirname(archive), file)),
        ),
        "do not use a candidate workspace as the published baseline",
    );
    assert(regular(archive).size < 256 * 1024 * 1024);
    assert.equal(fileHash(archive), sha256, "published distribution changed");
    const runtime = join(temp, "published");
    const output = execFileSync(
        "/usr/bin/python3",
        ["-IB", join(import.meta.dirname, "publication.py"), archive, sha256, runtime],
        { encoding: "utf8", stdio: "pipe", timeout: 60000 },
    );
    const identity = JSON.parse(output);
    assert.equal(fileHash(join(runtime, "release.json")), identity.release);
    const access = isolatedAdmission(runtime, official.candidate.version);
    return { ...pinned, ...identity, ...access };
}

export function distribution(record, temp) {
    const entries = supplemental(record).map((side) => {
        const expected = expectedBuild(record, side);
        const access = isolatedAdmission(join(temp, "published"), expected.version);
        if (access.status === "admitted")
            assert.deepEqual(access.expected, expected, "supplemental release identity mismatch");
        return [side, access];
    });
    if (entries.length) return Object.fromEntries(entries);
}

export function publishedSides(record) {
    return Object.keys(record.distribution ?? {}).filter(
        (key) => record.distribution[key].status === "admitted",
    );
}

export function verifyPublished(record) {
    const { published } = record;
    if (!published) return assert.equal(record.publication, undefined);
    const { archive, sha256, provenance } = published;
    assert.deepEqual(record.publication, { archive, sha256, provenance });
    const temp = mkdtempSync(join(tmpdir(), "verify-publication-"));
    try {
        assert.deepEqual(
            loadPublished(published, record.official, temp),
            published,
            "release identity or admission changed",
        );
        assert.deepEqual(
            distribution(record, temp),
            record.distribution,
            "supplemental publication changed",
        );
        if (published.status === "admitted")
            assert.deepEqual(published.expected, expectedBuild(record, "candidate"));
    } finally {
        rmSync(temp, { recursive: true, force: true });
    }
}

export function publishedRuntime(record, temp) {
    const runtime = join(temp, "published");
    const expected = expectedBuild(record, "candidate");
    assert.deepEqual(
        record.published.expected,
        expected,
        "published launcher does not match this build",
    );
    return runtime;
}
