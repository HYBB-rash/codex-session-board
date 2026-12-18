import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
    loadPublished,
    publication,
    verifyPublished,
} from "../../../scripts/compatibility/publication.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";

test("neither an installation nor an archive beside the checkout is publication evidence", () => {
    assert.equal(publication({ "target-rpm": "app", baseline: "abc" }), undefined);
    const path = { "published-archive": "/tmp/example" };
    const pin = { "published-sha256": sha256("approved digest") };
    assert.throws(() => publication(path));
    assert.throws(() => publication(pin));
    assert.throws(() => publication({ ...path, "published-sha256": "abc" }));
    const input = publication({ ...path, ...pin });
    assert.equal(input.provenance, "maintainer-attested-publication");
    assert.throws(() => verifyPublished({ publication: input }));
    assert.throws(() => verifyPublished({ published: input }));
});

test("development, experimental and unpinned packages never stand in for a release", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "release-input-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const option = { sha256: sha256("archive") };
    const file = (version) => join(dir, `session-board-${version}-linux-x86_64.tar.gz`);
    for (const id of ["1.2.3-local.4", "1.2.3-p1.aaaaaaaaaaaa", "1.2.3-rc.1", "dev"]) {
        const archive = file(id);
        writeFileSync(archive, "archive");
        assert.throws(() => loadPublished({ ...option, archive }, {}, dir), /stable publication/);
    }
    const archive = file("1.2.3");
    writeFileSync(archive, "replaced");
    assert.throws(() => loadPublished({ ...option, archive }, {}, dir), /distribution changed/);
    writeFileSync(join(dir, "candidate.json"), "{}");
    assert.throws(() => loadPublished({ ...option, archive }, {}, dir), /candidate workspace/);
});
