import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { linuxDesktopEntry } from "../../dist/installer/official/linux-entry.js";
import { targetPlan } from "./build.mjs";
import { requireBuilder } from "./macos/package.mjs";

test("Fedora RPM and development launchers use the host icon with distinct launcher identities", () => {
    const rpm = readFileSync(
        new URL("./fedora/codex-enhancer-trial.desktop", import.meta.url),
        "utf8",
    );
    const development = linuxDesktopEntry("/opt/example/cli.js");
    for (const entry of [rpm, development]) {
        assert.deepEqual(entry.match(/^Icon=.*$/gm), ["Icon=chatgpt"]);
        assert.match(entry, /^Name=Codex Enhancer$/m);
        assert.match(entry, /^Name\[zh_CN\]=Codex 增强版$/m);
        for (const field of ["Name", "GenericName", "Comment"]) {
            const values = entry.split("\n").filter((line) => line.startsWith(field + "="));
            assert.ok(values.every((line) => !/[\p{Script=Han}]/u.test(line)));
            for (const language of ["zh_CN", "zh_SG"]) {
                const translated = entry
                    .split("\n")
                    .filter((line) => line.startsWith(field + "[" + language + "]="));
                assert.equal(translated.length, values.length);
                assert.ok(translated.every((line) => /[\p{Script=Han}]/u.test(line)));
            }
        }
    }
    assert.match(rpm, /^StartupWMClass=codex-enhancer-trial$/m);
    assert.match(development, /^StartupWMClass=codex-enhancer$/m);
});

test("the packaging CLI resolves the process language before checking arguments", () => {
    for (const [language, message] of [
        ["en-US", "Expected --local, --all or --stage"],
        ["zh-CN", "请使用 --local、--all 或 --stage"],
    ]) {
        const result = spawnSync(
            process.execPath,
            ["scripts/distribution/build.mjs", "--invalid"],
            {
                encoding: "utf8",
                env: { ...process.env, CODEX_ENHANCER_LANGUAGE: language },
            },
        );
        assert.equal(result.status, 1);
        assert.ok(result.stderr.includes(message), result.stderr);
    }
});

test("local compilation and deferred Mac builds never contact an implicit SSH host", () => {
    assert.deepEqual(targetPlan("core", "linux-x86_64"), []);
    assert.deepEqual(targetPlan("local", "macos-arm64"), ["macos-arm64"]);
    assert.deepEqual(targetPlan("local", "windows-x64"), ["windows-x64"]);
    assert.deepEqual(targetPlan("stage", "linux-x86_64"), ["linux-x86_64", "windows-x64"]);
    assert.throws(() => targetPlan("stage", "windows-x64"), { issue: "fedora" });
    assert.throws(() => targetPlan("all", "linux-x86_64", ""), { issue: "macBuilder" });
    assert.deepEqual(targetPlan("all", "linux-x86_64", "verified-mac"), [
        "linux-x86_64",
        "macos-arm64",
        "windows-x64",
    ]);
});

test("Mac builds accept an explicit host alias without accepting shell or SSH arguments", () => {
    assert.equal(requireBuilder("ci.mac-01"), "ci.mac-01");
    for (const value of [
        undefined,
        "",
        "-F",
        "a b",
        "a;true",
        "host\nnext",
        "demo@host",
        "foo/bar",
    ])
        assert.throws(() => requireBuilder(value), { issue: "macBuilder" });
});
