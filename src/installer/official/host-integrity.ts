import { lstatSync, realpathSync } from "node:fs";
import { dirname } from "node:path";
import { sha256 } from "../file-hash.js";
import { allowErrno } from "../system-files.js";
import { launcherFault } from "./proof.js";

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
            if (inspect() !== fingerprint)
                throw launcherFault("package", "官方文件正在更新，请稍后重新启动。");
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

export function checkDebugProfile(dataDir: string) {
    let current = dataDir;
    for (;;) {
        const info = allowErrno(() => lstatSync(current), "ENOENT")?.value;
        if (info) {
            if (
                !info.isDirectory() ||
                realpathSync.native(current) !== current ||
                (process.platform !== "win32" &&
                    (info.uid !== process.getuid?.() || info.mode & 0o022))
            )
                throw new Error("默认资料目录存在重定向或其他用户可能写入，请从官方图标启动。");
            break;
        }
        const parent = dirname(current);
        if (current === parent) throw new Error("无法核实默认资料目录。");
        current = parent;
    }
}

export function discloseLocalDebug() {
    console.warn(
        "仅限可信个人设备。本机其他进程也可能连接调试端口，退出增强功能后端口可能保持开放，请完全退出 Codex 以关闭端口。",
    );
}

export function environmentProxyEnabled() {
    const { NODE_USE_ENV_PROXY, NODE_OPTIONS } = process.env;
    return (
        NODE_USE_ENV_PROXY === "1" ||
        process.execArgv.includes("--use-env-proxy") ||
        !!NODE_OPTIONS?.includes("--use-env-proxy")
    );
}
