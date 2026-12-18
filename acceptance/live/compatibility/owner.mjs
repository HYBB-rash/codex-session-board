import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { accessSync, constants, readFileSync } from "node:fs";
import { record } from "./trial.mjs";

assert(process.getuid() > 0);
const { rpm, version } = JSON.parse(readFileSync("/case.json", "utf8"));
assert.equal(rpm.name, `chatgpt-${version}-1.x86_64`);
const expected = [rpm.name, rpm.headerSha256, rpm.payloadSha256].join("\t");
const files = [
    "/usr/lib/chatgpt/ChatGPT",
    "/usr/lib/chatgpt/resources/app.asar",
    "/usr/lib/chatgpt/resources/webview.asar",
];
for (const file of [...files, "/usr/lib/sysimage/rpm/rpmdb.sqlite"]) {
    assert.throws(
        () => accessSync(file, constants.W_OK),
        (err) => err.code === "EROFS" || err.code === "EACCES",
    );
}
const rows = execFileSync(
    "/usr/bin/rpm",
    ["-qf", "--qf", "%{NEVRA}\t%{SHA256HEADER}\t%{PAYLOADSHA256}\n", ...files],
    {
        env: { PATH: "/usr/bin:/bin", LC_ALL: "C" },
        encoding: "utf8",
        timeout: 10000,
    },
)
    .trim()
    .split("\n");
assert.deepEqual(
    rows,
    files.map(() => expected),
);
record("runtime-rpm", rpm);
