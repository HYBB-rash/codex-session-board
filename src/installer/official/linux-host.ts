import { readFileSync, readlinkSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { isAbsolute, join } from "node:path";
import { linuxIssue } from "../../i18n/command/linux.js";
import { requireCompatibleRpm } from "../in-place/target.js";
import { officialApp, officialBinary, officialLauncher } from "../official-rpm.js";
import { bundledDesktop } from "../paths.js";
import { allowErrno } from "../system-files.js";
import { buildVerifier } from "./host-integrity.js";
import { linuxEnhancedId as developerEntry } from "./linux-entry.js";
export const linuxEnhancedId = bundledDesktop ? "codex-enhancer-trial" : developerEntry;

const verify = buildVerifier();
const files = [
    officialBinary,
    officialLauncher,
    ...[
        "version",
        "resources/app.asar",
        "resources/webview.asar",
        "resources/codex",
        "resources/linux-package-metadata.json",
        "resources/owl-electron-app.json",
    ].map((item) => join(officialApp, item)),
];

export function linuxBuild() {
    if (process.getuid?.() === 0) throw linuxIssue("regularUser");
    return verify(files, () => requireCompatibleRpm().package);
}

export function linuxCreated(ticks: string) {
    const boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
    return `${boot}:${ticks}`;
}

export function linuxDataDir(): string {
    const { XDG_CONFIG_HOME: config } = process.env;
    return join(config && isAbsolute(config) ? config : join(homedir(), ".config"), "Codex");
}

export function instanceLock(dataDir: string, pid: number): boolean {
    return (
        allowErrno(() => readlinkSync(join(dataDir, "SingletonLock")), "ENOENT")?.value ===
        `${hostname()}-${pid}`
    );
}
