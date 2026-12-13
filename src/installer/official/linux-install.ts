import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { inPlaceStatus } from "../in-place/index.js";
import { requireCompatibleRpm } from "../in-place/target.js";
import { officialBinary } from "../official-rpm.js";
import { assertRemovalSafe } from "../protected-data.js";
import { verifyRelease } from "../release/manifest.js";
import { selectRelease } from "../release/store.js";
import { publishFile, withTemporaryDirectorySync } from "../system-files.js";
import { linuxEnhancedId, linuxStockId } from "./linux-launch.js";
import { migrateLinuxBoard } from "./linux-migration.js";
import { linuxDesktopProcesses } from "./linux-process.js";

const { XDG_DATA_HOME: xdg } = process.env;
const data = xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".local/share");
export const linuxOfficialRoot = join(data, "codex-enhancer", "official");
const applications = join(data, "applications");
const marker = "X-CodexEnhancer-Managed=true";

function desktopArgument(value: string): string {
    if ([...value].some((character) => character.charCodeAt(0) < 32))
        throw new Error("启动器路径包含控制字符");
    const escaped = value.replaceAll("%", "%%").replace(/["`$\\]/g, "\\$&");
    return `"${escaped.replaceAll("\\", "\\\\")}"`;
}

export function stockEntry(entry: string, command: string): string {
    const blocks = entry.trimEnd().split(/(?=^\[)/m);
    const main = blocks.findIndex((block) => block.startsWith("[Desktop Entry]"));
    if (main < 0 || !/^Exec=/m.test(blocks[main] ?? "")) throw new Error("无法识别 RPM 桌面入口");
    blocks[main] = (blocks[main] ?? "")
        .replace(/^Exec=.*$/m, () => `Exec=${command} %U\n${marker}`)
        .replace(/^DBusActivatable=.*\n?/m, "");
    return `${blocks.join("")}\n`;
}

export function canManageEntry(file: string): boolean {
    const info = lstatSync(file, { throwIfNoEntry: false });
    return !info || (info.isFile() && readFileSync(file, "utf8").split("\n").includes(marker));
}

function assertOwned(file: string): void {
    if (!canManageEntry(file)) throw new Error(`已有用户自定义桌面入口，已保留：${file}`);
}

function replace(target: string, contents: string) {
    const staged = join(dirname(target), `.codex-enhancer-${randomUUID()}`);
    try {
        publishFile(staged, target, contents, 0o644);
    } finally {
        rmSync(staged, { force: true });
    }
}

function requireEnhancedExit() {
    if (
        linuxDesktopProcesses(officialBinary).some(({ args }) =>
            args.includes(`--class=${linuxEnhancedId}`),
        )
    )
        throw new Error("请先保存输入并完全退出 Codex 增强版。");
}

export function installLinuxLauncher(candidate: string) {
    requireEnhancedExit();
    const state = join(linuxOfficialRoot, "state");
    const stock = join(applications, `${linuxStockId}.desktop`);
    const enhanced = join(applications, `${linuxEnhancedId}.desktop`);
    assertOwned(enhanced);
    if (inPlaceStatus().kind !== "not-installed")
        throw new Error("请完全退出 Codex，用现有 CLI 执行 uninstall --in-place 后重试。");
    requireCompatibleRpm();
    verifyRelease(candidate, "linux-official");
    const stockFile = readFileSync(`/usr/share/applications/${linuxStockId}.desktop`, "utf8");
    const cli = join(linuxOfficialRoot, "dist", "bin", "codex-enhancer.js");
    const command = `${desktopArgument(process.execPath)} ${desktopArgument(cli)} official desktop`;
    const original = stockEntry(stockFile, `${command} open-original`);
    mkdirSync(state, { recursive: true, mode: 0o700 });
    migrateLinuxBoard(state);
    const dist = join(linuxOfficialRoot, "dist");
    if (join(candidate, "dist") !== dist) {
        assertRemovalSafe(dist);
        withTemporaryDirectorySync(join(linuxOfficialRoot, ".install-"), (staging) => {
            const files = join(staging, "dist");
            cpSync(join(candidate, "dist"), files, { recursive: true });
            if (lstatSync(dist, { throwIfNoEntry: false }))
                execFileSync("/usr/bin/mv", ["--exchange", "--no-copy", "-T", files, dist]);
            else renameSync(files, dist);
        });
    }
    mkdirSync(applications, { recursive: true });
    selectRelease(candidate, join(state, "releases"));
    if (canManageEntry(stock)) replace(stock, original);
    replace(
        enhanced,
        `[Desktop Entry]\n${marker}\nType=Application\nName=Codex 增强版\nExec=${command} start\nIcon=applications-development\nTerminal=false\nStartupNotify=true\nStartupWMClass=${linuxEnhancedId}\nCategories=Development;\n`,
    );
    removeLegacyEntry(applications);
    return { path: enhanced, stock };
}

export function removeLegacyEntry(directory: string) {
    const legacy = join(directory, "codex-desktop.desktop");
    if (canManageEntry(legacy)) rmSync(legacy, { force: true });
}

export function uninstallLinuxLauncher(): void {
    requireEnhancedExit();
    assertRemovalSafe(join(linuxOfficialRoot, "dist"));
    assertRemovalSafe(join(linuxOfficialRoot, "state", "releases"));
    const entries = [linuxEnhancedId, linuxStockId].map((id) =>
        join(applications, `${id}.desktop`),
    );
    for (const file of entries) if (canManageEntry(file)) rmSync(file, { force: true });
    removeLegacyEntry(applications);
    rmSync(join(linuxOfficialRoot, "dist"), { recursive: true, force: true });
    rmSync(join(linuxOfficialRoot, "state", "releases"), { recursive: true, force: true });
}
