export const linuxEnhancedId = "codex-enhancer";
export const linuxHostIcon = "chatgpt";
const marker = "X-CodexEnhancer-Managed=true";

function invalidPath() {
    return new TypeError("ERR_INVALID_DESKTOP_ARGUMENT");
}
function desktopArgument(value: string, invalid: () => Error): string {
    if ([...value].some((character) => character.charCodeAt(0) < 32)) throw invalid();
    const escaped = value.replaceAll("%", "%%").replace(/["`$\\]/g, "\\$&");
    return `"${escaped.replaceAll("\\", "\\\\")}"`;
}

function render(cli: string, icon: string, name: string, invalid: () => Error) {
    const command = `${desktopArgument(process.execPath, invalid)} ${desktopArgument(cli, invalid)} official desktop`;
    return `[Desktop Entry]\n${marker}\nType=Application\nName=${name}\nExec=${command} start\nIcon=${icon}\nTerminal=false\nStartupNotify=true\nStartupWMClass=${linuxEnhancedId}\nCategories=Development;\n`;
}

export function linuxDesktopEntry(cli: string, invalid = invalidPath) {
    return render(
        cli,
        linuxHostIcon,
        "Codex Enhancer\nName[zh_CN]=Codex 增强版\nName[zh_SG]=Codex 增强版",
        invalid,
    );
}

export function previousLinuxDesktopEntry(
    cli: string,
    icon: typeof linuxHostIcon | "applications-development" = linuxHostIcon,
    invalid = invalidPath,
) {
    return render(cli, icon, "Codex 增强版", invalid);
}
