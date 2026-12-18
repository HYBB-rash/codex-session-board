import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { trialBeforeWindow, verifyTrialWindow } from "../../../scripts/compatibility/trial.mjs";

test("the old build and same-build target require their own actual launcher for every runtime", (t) => {
    const root = mkdtempSync(join(tmpdir(), "reference-check-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const version = "26.2.7";
    const rpm = { name: `chatgpt-${version}-1.x86_64`, version };
    const expected = { version, archiveSha256: "a".repeat(64) };
    const access = { status: "admitted", expected };
    const record = {
        official: { candidate: rpm, reference: rpm },
        access: { candidate: access, reference: access },
    };
    const stock = {
        kind: "stock",
        package: rpm.name,
        version,
        archive: "resources/app.asar",
        entry: ".vite/build/early-bootstrap.js",
        sha256: expected.archiveSha256,
    };
    const context = { apps: { reference: join(root, "usr/lib/chatgpt") } };
    for (const side of ["reference", "candidate"]) {
        for (const phase of ["before", "after", "installed", "installed-zh"]) {
            const validate = () => verifyTrialWindow(root, record, phase, side);
            assert.throws(validate);
            assert.throws(() =>
                trialBeforeWindow({ record, dir: root }, context, "/missing", phase, side),
            );
            const file = join(
                root,
                `${phase + (side === "reference" ? "-reference" : "")}-launcher.json`,
            );
            writeFileSync(file, JSON.stringify({ status: "launcher-blocked", stock }));
            assert.throws(validate);
            writeFileSync(file, JSON.stringify({ status: "admitted", stock }));
            validate();
        }
    }
});
