import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";

test("same maintenance snapshot, same tar digest across filesystem times and creation order", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "p1-archive-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const code = [
        "import runpy",
        "package=runpy.run_path('scripts/board-candidate.py')['package_environment']",
        "assert package({'commit':'regular'}) is None",
        "print(package({'archiveMtime':1000})['TAR_OPTIONS'])",
    ];
    const options = execFileSync("python3", ["-I", "-B", "-c", code.join("\n")], {
        encoding: "utf8",
    }).trim();
    const pack = (folder) =>
        sha256(
            execFileSync("tar", ["-czf", "-", "-C", folder, "."], {
                env: { PATH: "/usr/bin:/bin", TAR_OPTIONS: options },
            }),
        );
    const a = join(dir, "first"),
        b = join(dir, "second");
    mkdirSync(a);
    mkdirSync(b);
    for (const [folder, names, stamp] of [
        [a, ["a", "b"], 500],
        [b, ["b", "a"], 1500],
    ]) {
        for (const file of names) {
            const path = join(folder, file);
            writeFileSync(path, file);
            utimesSync(path, stamp, stamp);
        }
        utimesSync(folder, stamp, stamp);
    }
    assert.equal(pack(a), pack(b));
    writeFileSync(join(b, "a"), "altered");
    assert.notEqual(pack(a), pack(b));
});
