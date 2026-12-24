import { lstatSync, realpathSync } from "node:fs";
import { dirname } from "node:path";
import { controlIssue, controlText } from "../../i18n/command/control.js";
import { sha256 } from "../file-hash.js";
import { allowErrno } from "../system-files.js";
import { launcherFault } from "./proof.js";

function identity(file: string): string {
    const info = lstatSync(file, { bigint: true });
    if (!info.isFile() || realpathSync.native(file) !== file) throw controlIssue("path", { file });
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
            if (inspect() !== fingerprint) throw launcherFault("package", controlText("updating"));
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
                throw controlIssue("profile");
            break;
        }
        const parent = dirname(current);
        if (current === parent) throw controlIssue("directory");
        current = parent;
    }
}

export function discloseLocalDebug() {
    console.warn(controlText("debugging"));
}

export function environmentProxyEnabled() {
    const { NODE_USE_ENV_PROXY, NODE_OPTIONS } = process.env;
    return (
        NODE_USE_ENV_PROXY === "1" ||
        process.execArgv.includes("--use-env-proxy") ||
        !!NODE_OPTIONS?.includes("--use-env-proxy")
    );
}
