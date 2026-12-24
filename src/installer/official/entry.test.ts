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
        assert.equal(result.stdout, "");
        assert.doesNotMatch(result.stderr, /ERR_ACCESS_DENIED/);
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
        assert.equal(result.stdout, "");
        assert.ok(result.stderr.trim());
    }
});

test("CLI help and rejected actions use the process language, preserving user input literally", () => {
    const bin = join(__dirname, "../../bin");
    for (const [language, system, usage, board, retired, invalid] of [
        ["auto", "zh_CN.UTF-8", "用法", "连接到已启动的", "独立恢复工具", "命令选项无效"],
        ["auto", "fr_FR", "Usage", "Connect to", "recovery tool", "Invalid command option"],
        ["en-US", "zh_CN", "Usage", "Connect to", "recovery tool", "Invalid command option"],
        ["zh-CN", "en_US", "用法", "连接到已启动的", "独立恢复工具", "命令选项无效"],
    ] as const) {
        function run(program: string, status: number, ...args: string[]) {
            const result = spawnSync(
                process.execPath,
                ["--permission", "--allow-fs-read=*", join(bin, program + ".js"), ...args],
                {
                    encoding: "utf8",
                    env: {
                        ...process.env,
                        LC_ALL: system,
                        LANGUAGE: "",
                        CODEX_ENHANCER_UI_LANGUAGES: "",
                        CODEX_ENHANCER_LANGUAGE: language,
                    },
                },
            );
            assert.equal(result.status, status, result.stderr);
            return status ? result.stderr : result.stdout;
        }
        assert.ok(run("codex-enhancer", 0).startsWith(usage));
        assert.ok(run("codex-enhancer", 1, "install", "--copy").includes(retired));
        assert.ok(run("codex-session-board", 0, "--help").includes(board));
        assert.ok(run("codex-session-board", 1, "--missing").includes(invalid));
        const command = "未定义-{command}-$&";
        assert.ok(run("codex-session-board", 1, command).includes(command));
    }
});
