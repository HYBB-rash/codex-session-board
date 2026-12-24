import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { macSources } from "./package.mjs";

test("the offline Mac build input includes the pre-runtime shell messages", {
    skip: process.platform === "win32",
}, () => {
    assert.ok(macSources.includes("scripts/distribution/macos/language.sh"));
    for (const [preferred, language, expected] of [
        ["zh-Hans-CN:en", "", "用法"],
        ["en-GB:zh-SG", "", "Usage"],
        ["zh-TW:fr", "", "Usage"],
        ["zh-Hans-CN", "en-US", "Usage"],
        ["en-US", "zh_CN.UTF-8", "用法"],
    ]) {
        const result = spawnSync("sh", [macSources.at(-1)], {
            env: {
                PATH: process.env.PATH,
                LANG: "en_US.UTF-8",
                CODEX_ENHANCER_LANGUAGE: language,
                CODEX_ENHANCER_UI_LANGUAGES: preferred,
            },
            encoding: "utf8",
        });
        assert.equal(result.status, 1);
        assert.match(result.stderr, new RegExp("^" + expected));
        assert.match(result.stderr, /sh build.sh \/payload X.Y.Z \/output.pkg/);
    }
});
