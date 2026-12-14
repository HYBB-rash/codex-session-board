import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import test from "node:test";

test("retired launch and install routes refuse before any system access", () => {
    const cli = join(__dirname, "../../bin/codex-enhancer.js");
    for (const args of [
        "install --copy",
        "install --in-place",
        "update --in-place sample",
        "in-place-check",
        "purge-in-place-data",
        "uninstall",
        "rollback",
    ]) {
        const result = spawnSync(
            process.execPath,
            ["--permission", "--allow-fs-read=*", cli, ...args.split(" ")],
            { encoding: "utf8" },
        );
        assert.equal(result.status, 1, args);
        assert.match(result.stderr, /独立恢复工具/);
    }
});

test("internal controller mode cannot be started as a command or with a fabricated lock flag", () => {
    for (const args of [["serve"], ["--linux-launch-locked", "start"]]) {
        const result = spawnSync(
            process.execPath,
            [join(__dirname, "../../bin/codex-enhancer.js"), "official", ...args],
            { encoding: "utf8" },
        );
        assert.equal(result.status, 1);
        assert.match(result.stderr, /控制器仅由启动器创建|参数无效|用法/);
    }
});
