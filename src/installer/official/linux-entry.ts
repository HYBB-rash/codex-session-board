import { bundledDesktop } from "../paths.js";

export const linuxEnhancedId = bundledDesktop ? "codex-enhancer-trial" : "codex-enhancer";
const marker = "X-CodexEnhancer-Managed=true";

function desktopArgument(value: string): string {
    if ([...value].some((character) => character.charCodeAt(0) < 32))
        throw new Error("启动器路径包含控制字符");
    const escaped = value.replaceAll("%", "%%").replace(/["`$\\]/g, "\\$&");
    return `"${escaped.replaceAll("\\", "\\\\")}"`;
}

function linuxDesktopEntryWithIcon(cli: string, icon: string) {
    const command = `${desktopArgument(process.execPath)} ${desktopArgument(cli)} official desktop`;
    return `[Desktop Entry]\n${marker}\nType=Application\nName=Codex 增强版\nExec=${command} start\nIcon=${icon}\nTerminal=false\nStartupNotify=true\nStartupWMClass=${linuxEnhancedId}\nCategories=Development;\n`;
}

export function linuxDesktopEntry(cli: string) {
    return linuxDesktopEntryWithIcon(cli, "chatgpt");
}

export function previousLinuxDesktopEntry(cli: string) {
    return linuxDesktopEntryWithIcon(cli, "applications-development");
}
