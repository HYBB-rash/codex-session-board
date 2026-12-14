import { lstatSync, realpathSync } from "node:fs";
import { sha256 } from "../file-hash.js";

function identity(file: string): string {
    const info = lstatSync(file, { bigint: true });
    if (!info.isFile() || realpathSync.native(file) !== file)
        throw new Error(`官方文件路径无法核实：${file}`);
    return [file, info.dev, info.ino, info.ctimeNs, info.mtimeNs, info.size].join(":");
}

export function buildVerifier() {
    let checked: { fingerprint: string; version: string } | undefined;
    return (files: readonly string[], verify: () => string) => {
        const inspect = () => sha256(JSON.stringify(files.map(identity)));
        const fingerprint = inspect();
        if (checked?.fingerprint !== fingerprint) {
            checked = undefined;
            const version = verify();
            if (inspect() !== fingerprint) throw new Error("官方文件正在更新，请稍后重新启动。");
            checked = { version, fingerprint };
        }
        return `${checked.version}:${fingerprint}`;
    };
}

export function officialEnvironment() {
    return Object.fromEntries(
        Object.entries(process.env).filter(
            ([key]) =>
                !/^(?:CODEX_|ELECTRON_|DYLD_|LD_|CHROME_|CHROMIUM_|NODE_OPTIONS$|NODE_PATH$|BASH_ENV$|ENV$)/i.test(
                    key,
                ),
        ),
    );
}

export const debugArguments = [
    "--remote-debugging-port=0",
    "--remote-debugging-address=127.0.0.1",
] as const;

export function defaultDebugArguments(args: readonly string[]): boolean {
    return (
        debugArguments.every((flag) => args.includes(flag)) &&
        args.filter((arg) => arg.startsWith("--remote-debugging")).length === 2 &&
        !args.some((arg) =>
            /^--(?:user-data-dir|profile-directory|no-sandbox|disable-(?:sandbox|web-security|setuid-sandbox)|remote-allow-origins|inspect(?:-brk)?)(?:=|$)/i.test(
                arg,
            ),
        )
    );
}
