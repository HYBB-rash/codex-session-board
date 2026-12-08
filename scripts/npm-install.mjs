import { spawnSync } from "node:child_process";

if (["run", "run-script"].includes(process.env.npm_command)) {
    const args = process.argv.slice(2);
    const { error, status } = spawnSync("bash", ["scripts/install.sh", ...args], {
        stdio: "inherit",
    });
    if (error) throw error;
    process.exitCode = status ?? 1;
}
