import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

function installStep(program, args) {
    const { error, status } = spawnSync(program, args, { stdio: "inherit" });
    if (error) throw error;
    process.exitCode = status ?? 1;
    return status === 0;
}

if (["run", "run-script"].includes(process.env.npm_command)) {
    const args = process.argv.slice(2);
    if (process.platform === "win32") {
        if (args.length) {
            const { installMessage } = await import("./install-message.mjs");
            throw new Error(installMessage("official"));
        }
        if (existsSync("release.json") || installStep(process.execPath, ["scripts/build.mjs"]))
            installStep(process.execPath, ["dist/bin/codex-enhancer.js", "install"]);
    } else installStep("bash", ["scripts/install.sh", ...args]);
}
