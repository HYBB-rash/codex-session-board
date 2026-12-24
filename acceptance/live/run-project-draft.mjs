import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fedoraProfiles } from "../../dist/extensions/desktop/fedora-profiles.js";
import { requireCompatibleRpm } from "../../dist/installer/in-place/target.js";
import { officialApp } from "../../dist/installer/official-rpm.js";
import { locateModes } from "../../scripts/compatibility/diagnosis.mjs";
import { json, save } from "../../scripts/compatibility/evidence.mjs";
import { runtimeRpm } from "../../scripts/compatibility/qualification.mjs";
import { rpcContract, verifyRpcCache } from "../../scripts/compatibility/rpc-contract.mjs";
import { buildIndex } from "../../scripts/composer-build-index.mjs";

const {
    values: { native },
    positionals,
} = parseArgs({
    options: { native: { type: "boolean", default: false } },
    allowPositionals: true,
});
const delay = Number(positionals[0] ?? (native ? 1000 : 32400));
assert(
    positionals.length <= 1 && Number.isSafeInteger(delay) && delay >= 0 && delay <= 2147483647,
    "usage: node acceptance/live/run-project-draft.mjs [--native] [milliseconds]",
);
assert(process.getuid?.() > 0);
const { build, package: name } = requireCompatibleRpm();
const version = build.codexVersion;
const profile = fedoraProfiles.find((entry) => entry.version === version);
assert(profile, "no reviewed project fixture for installed RPM");
const evidence = mkdtempSync(join(tmpdir(), "board-project-draft-"));
console.log({ version, native, delay, evidence });
const { path } = buildIndex({
    resources: join(officialApp, "resources"),
    out: join(evidence, "index"),
    platform: "linux",
    arch: "x64",
});
const index = json(path);
assert.equal(index.build.version, version);
assert.deepEqual(index.build.archives, {
    "app.asar": profile.archiveSha256,
    "webview.asar": profile.rendererSha256,
});
const rpm = runtimeRpm({ name, ...profile });
const rpc = rpcContract(index);
const file = join(evidence, "case.json");
save(file, { version, locale: "en-US", native, delay, rpm, rpc, roles: locateModes(index) });
const runtime = resolve(import.meta.dirname, "../..");
const args = [
    "acceptance/live/compatibility/window.sh",
    officialApp,
    runtime,
    file,
    join(evidence, "window"),
    "--project-draft",
];
const { status, stdout, stderr, error } = spawnSync("/usr/bin/bash", args, {
    cwd: runtime,
    timeout: delay + 150000,
    encoding: "utf8",
});
save(join(evidence, "window.log"), (stdout ?? "") + (stderr ?? ""));
if (error) throw error;
const events = stdout
    .split("\n")
    .filter((line) => line.startsWith('{"phase":'))
    .map((line) => JSON.parse(line));
for (const { phase, value } of events)
    if (
        ["before-send", "native-binding", "project-results", "failure", "project-draft"].includes(
            phase,
        )
    )
        console.log(phase, value);
assert.equal(status, 0);
assert(!events.some((e) => e.phase === "failure" || e.phase === "ownership-lost"));
const observed = (key) => {
    const records = events.filter((e) => e.phase === key);
    assert.equal(records.length, 1, key);
    return records[0].value;
};
assert.deepEqual(observed("runtime-rpm"), rpm);
verifyRpcCache(rpc, observed("rpc-cache"));
assert(observed("project-draft").elapsed >= delay);
assert.equal(observed("project-draft").native, native);
