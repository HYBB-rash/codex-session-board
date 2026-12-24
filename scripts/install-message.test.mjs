import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

test("installation refusal works before compilation and never enters an obsolete workflow", {
    skip: process.platform === "win32",
}, () => {
    for (const [name, message, zh, en] of [
        ["install", "official", "仅支持官方窗口", "official desktop"],
        ["install-copy", "retired", "旧安装入口", "old installer"],
        ["install-in-place", "retired", "旧安装入口", "old installer"],
        ["uninstall", "retired", "旧安装入口", "old installer"],
    ]) {
        for (const [LANG, CODEX_ENHANCER_LANGUAGE, expected] of [
            ["zh_CN.UTF-8", "auto", zh],
            ["zh_CN.UTF-8", "en", en],
            ["fr_FR", "auto", en],
        ]) {
            const env = { LANG, CODEX_ENHANCER_LANGUAGE, PATH: process.env.PATH };
            const run = (cli, args) =>
                spawnSync(cli, args, { encoding: "utf8", env, cwd: import.meta.dirname });
            const result = run("bash", [name + ".sh", "--obsolete"]);
            assert.equal(result.status, 2);
            assert.equal(result.stdout, "");
            assert.match(result.stderr, new RegExp(expected));
            assert.equal(
                result.stderr,
                run(process.execPath, ["install-message.mjs", message]).stderr,
            );
        }
    }
});
