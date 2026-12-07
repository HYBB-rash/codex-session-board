import { randomUUID } from "node:crypto";
import { cpSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { inPlaceStatus } from "../in-place/index.js";
import { verifyRelease } from "../release/manifest.js";
import { selectRelease } from "../release/store.js";
import { allowErrno, publishFile, withTemporaryDirectorySync } from "../system-files.js";
import { linuxEnhancedId, linuxStockId } from "./linux-launch.js";
import { migrateLinuxBoard } from "./linux-migration.js";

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
        .replace(/^Exec=.*$/m, () => `Exec=${command} %u\n${marker}`)
        .replace(/^DBusActivatable=.*\n?/m, "");
    return `${blocks.join("")}\n`;
}

function assertOwned(file: string): void {
    const info = lstatSync(file, { throwIfNoEntry: false });
    if (info && (!info.isFile() || !readFileSync(file, "utf8").split("\n").includes(marker)))
        throw new Error(`已有用户自定义桌面入口，已保留：${file}`);
}

function replace(target: string, contents: string) {
    const staged = join(dirname(target), `.codex-enhancer-${randomUUID()}`);
    try {
        publishFile(staged, target, contents, 0o644);
    } finally {
        rmSync(staged, { force: true });
    }
}

export function verifyLinuxOfficialRelease(candidate: string, id?: string) {
    const manifest = verifyRelease(candidate, "linux-x86_64", id);
    if (!manifest.files.some(({ path }) => path === "installer/official/linux-command.js"))
        throw new Error("此发行包不支持 Linux 增强版启动器。");
    return manifest;
}

export function installLinuxLauncher(candidate: string) {
    const state = join(linuxOfficialRoot, "state");
    const stock = join(applications, `${linuxStockId}.desktop`);
    const enhanced = join(applications, `${linuxEnhancedId}.desktop`);
    for (const file of [stock, enhanced]) assertOwned(file);
    if (inPlaceStatus().kind !== "not-installed")
        throw new Error("请完全退出 Codex，用现有 CLI 执行 uninstall --in-place 后重试。");
    verifyLinuxOfficialRelease(candidate);
    const stockFile = readFileSync(`/usr/share/applications/${linuxStockId}.desktop`, "utf8");
    const cli = join(linuxOfficialRoot, "dist", "bin", "codex-enhancer.js");
    const command = `${desktopArgument(process.execPath)} ${desktopArgument(cli)} official desktop`;
    const original = stockEntry(stockFile, `${command} open-original`);
    mkdirSync(state, { recursive: true, mode: 0o700 });
    migrateLinuxBoard(state);
    const dist = join(linuxOfficialRoot, "dist");
    if (!allowErrno(() => readFileSync(cli), "ENOENT")) {
        withTemporaryDirectorySync(join(linuxOfficialRoot, ".install-"), (staging) => {
            const files = join(staging, "dist");
            cpSync(join(candidate, "dist"), files, { recursive: true });
            renameSync(files, dist);
        });
    }
    mkdirSync(applications, { recursive: true });
    selectRelease(candidate, join(state, "releases"));
    replace(stock, original);
    replace(
        enhanced,
        `[Desktop Entry]\n${marker}\nType=Application\nName=Codex 增强版\nExec=${command} start\nIcon=applications-development\nTerminal=false\nStartupNotify=true\nStartupWMClass=${linuxEnhancedId}\nCategories=Development;\n`,
    );
    return { path: enhanced, stock };
}

export function uninstallLinuxLauncher(): void {
    const entries = [linuxEnhancedId, linuxStockId].map((id) =>
        join(applications, `${id}.desktop`),
    );
    for (const file of entries) assertOwned(file);
    for (const file of entries) rmSync(file, { force: true });
    rmSync(join(linuxOfficialRoot, "dist"), { recursive: true, force: true });
    rmSync(join(linuxOfficialRoot, "state", "releases"), { recursive: true, force: true });
}
