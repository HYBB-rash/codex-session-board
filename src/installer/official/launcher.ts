import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import * as path from "node:path";
import { launcherIssue, launcherText } from "../../i18n/command/launcher.js";
import { type Locale, locales } from "../../i18n/core.js";
import { outputDir } from "../paths.js";
import { windowsShortcut } from "./windows-shortcut.js";

export interface LauncherInstall {
    path: string;
}

function quote(value: string): string {
    return `'${value.replaceAll("'", "'\\''")}'`;
}

function infoPlist(previous = false): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleName</key><string>Codex 看板</string>
    <key>CFBundleDisplayName</key><string>Codex 看板</string>
${previous ? "" : "    <key>CFBundleDevelopmentRegion</key><string>en</string>\n"}    <key>CFBundleIdentifier</key><string>com.hongyong.codex-board-launcher</string>
    <key>CFBundleExecutable</key><string>launcher</string>
    <key>CFBundlePackageType</key><string>APPL</string>
    <key>CFBundleShortVersionString</key><string>1.0</string>
    <key>CFBundleVersion</key><string>1</string>
    <key>LSMinimumSystemVersion</key><string>12.0</string>
    <key>LSUIElement</key><true/>
    <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
`;
}

const legacyNotification =
    '    /usr/bin/osascript -e \'display notification "请查看启动日志。如 Codex 已在运行，请完全退出后重试。" with title "Codex 看板启动失败"\' >/dev/null 2>&1 || true';
const localizedNotification =
    "    /usr/bin/osascript -e 'on run argv' -e 'set bundleFile to POSIX file (item 1 of argv) as alias' -e 'display notification (localized string \"message\" in bundle bundleFile) with title (localized string \"title\" in bundle bundleFile)' -e 'end run' \"${0:A:h:h:h}\" >/dev/null 2>&1 || true";
const folders: Record<Locale, string> = { "en-US": "en.lproj", "zh-CN": "zh-Hans.lproj" };

export function macLauncherResources() {
    const { board, message, title } = launcherText.catalog;
    return locales.flatMap((locale) => {
        const folder = folders[locale];
        const name = JSON.stringify(board[locale]);
        return [
            {
                folder,
                file: "InfoPlist.strings",
                data: `CFBundleName = ${name};\nCFBundleDisplayName = ${name};\n`,
            },
            {
                folder,
                file: "Localizable.strings",
                data: `message = ${JSON.stringify(message[locale])};\ntitle = ${JSON.stringify(title[locale])};\n`,
            },
        ];
    });
}

function launcherScript(previous = false): string {
    const cli = path.join(outputDir, "bin", "codex-enhancer.js");
    const argv = ["official", "start"].map(quote).join(" ");
    const node = process.execPath;
    return `#!/bin/zsh
set -u
node=${quote(node)}
log="$HOME/Library/Logs/codex-board-launcher.log"
mkdir -p "$HOME/Library/Logs"
if ! "$node" ${quote(cli)} ${argv} >>"$log" 2>&1; then
${previous ? legacyNotification : localizedNotification}
    exit 1
fi
`;
}

function matchesLauncher(script: string, info: string, contents: string) {
    const source = readFileSync(script, "utf8"),
        manifest = readFileSync(info, "utf8");
    if (source === launcherScript(true) && manifest === infoPlist(true)) return true;
    if (source !== launcherScript() || manifest !== infoPlist()) return false;
    return macLauncherResources().every(({ folder, file, data }) => {
        const resource = path.join(contents, "Resources", folder, file);
        return (
            lstatSync(resource, { throwIfNoEntry: false })?.isFile() &&
            realpathSync.native(resource) === resource &&
            readFileSync(resource, "utf8") === data
        );
    });
}

export function installLauncher(options: { destination?: string } = {}): LauncherInstall {
    if (process.platform === "win32") return windowsShortcut("install", options.destination);
    if (process.platform !== "darwin") throw launcherIssue("macOnly");
    const destination =
        options.destination ?? path.join(homedir(), "Applications", "Codex 看板.app");
    const parent = path.dirname(destination);
    mkdirSync(parent, { recursive: true, mode: 0o755 });
    if (realpathSync.native(parent) !== parent || path.basename(destination) !== "Codex 看板.app")
        throw launcherIssue("destination");
    const contents = path.join(destination, "Contents");
    const script = path.join(contents, "MacOS", "launcher");
    const info = path.join(contents, "Info.plist");
    const existing = lstatSync(destination, { throwIfNoEntry: false });
    if (existing) {
        if (
            !existing.isDirectory() ||
            realpathSync.native(script) !== script ||
            realpathSync.native(info) !== info ||
            !matchesLauncher(script, info, contents)
        )
            throw launcherIssue("otherApp");
    } else {
        mkdirSync(destination, { mode: 0o700 });
        mkdirSync(path.dirname(script), { recursive: true, mode: 0o755 });
        writeFileSync(script, launcherScript(), { mode: 0o755, flag: "wx" });
        writeFileSync(info, infoPlist(), { flag: "wx" });
        for (const { folder, file, data } of macLauncherResources()) {
            const resource = path.join(contents, "Resources", folder);
            mkdirSync(resource, { recursive: true, mode: 0o755 });
            writeFileSync(path.join(resource, file), data, { flag: "wx" });
        }
        writeFileSync(path.join(contents, "PkgInfo"), "APPL????", { flag: "wx" });
        execFileSync("/usr/bin/codesign", ["--sign", "-", destination], { stdio: "pipe" });
    }
    execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", destination], {
        stdio: "pipe",
    });
    return { path: destination };
}
