import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { inPlaceStatus } from "../in-place/index.js";
import { requireCompatibleRpm } from "../in-place/target.js";
import { officialBinary } from "../official-rpm.js";
import { verifyRelease } from "../release/manifest.js";
import { releasePointer, selectRelease } from "../release/store.js";
import { publishFile } from "../system-files.js";
import { requireIsolatedState } from "./control.js";
import { linuxEnhancedId } from "./linux-launch.js";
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

const state = join(linuxOfficialRoot, "state");
const store = join(state, "releases");
const enhanced = join(applications, `${linuxEnhancedId}.desktop`);

function entry(id: string) {
    const cli = join(store, id, "dist", "bin", "codex-enhancer.js");
    const command = `${desktopArgument(process.execPath)} ${desktopArgument(cli)} official desktop`;
    return `[Desktop Entry]\n${marker}\nType=Application\nName=Codex 增强版\nExec=${command} start\nIcon=applications-development\nTerminal=false\nStartupNotify=true\nStartupWMClass=${linuxEnhancedId}\nCategories=Development;\n`;
}

function assertOwned() {
    const info = lstatSync(enhanced, { throwIfNoEntry: false });
    if (!info) return;
    if (
        info.isFile() &&
        info.nlink === 1 &&
        info.uid === process.getuid?.() &&
        realpathSync.native(enhanced) === enhanced
    ) {
        const contents = readFileSync(enhanced, "utf8");
        const id = /\/releases\/([a-f0-9]{64})\/dist\/bin\/codex-enhancer\.js/.exec(contents)?.[1];
        if (id && contents === entry(id)) return;
    }
    throw new Error(`已有自定义或旧版桌面入口，已保留：${enhanced}`);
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
    assertOwned();
    requireIsolatedState(join(state, "window-v2"));
    if (inPlaceStatus().kind !== "not-installed")
        throw new Error("旧安装状态待核对，请使用独立恢复工具。");
    requireCompatibleRpm();
    verifyRelease(candidate, "linux-official");
    mkdirSync(applications, { recursive: true });
    mkdirSync(store, { recursive: true, mode: 0o700 });
    if (realpathSync.native(store) !== store || realpathSync.native(applications) !== applications)
        throw new Error("安装路径存在重定向");
    selectRelease(candidate, store);
    const selected = releasePointer(store);
    if (!selected) throw new Error("找不到已安装的运行时");
    verifyRelease(join(store, selected.current), "linux-official", selected.current);
    assertOwned();
    replace(enhanced, entry(selected.current));
    return { path: enhanced };
}

export function removeLegacyEntry(directory: string) {
    const legacy = join(directory, "codex-desktop.desktop");
    if (canManageEntry(legacy)) rmSync(legacy, { force: true });
}

export function uninstallLinuxLauncher(): void {
    requireEnhancedExit();
    assertOwned();
    rmSync(enhanced, { force: true });
}
