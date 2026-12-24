import {
    linkSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    renameSync,
    unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { launcherIssue, launcherText } from "../../i18n/command/launcher.js";
import { getLocale, type Locale } from "../../i18n/core.js";
import { sha256 } from "../file-hash.js";
import { outputDir } from "../paths.js";
import { writePrivateFile } from "../system-files.js";
import { controlRoot } from "./control.js";
import { powershellString, windowsPowerShell } from "./windows.js";

type Action = "install" | "update" | "uninstall";

const knownShortcuts: Record<Locale, string> = {
    "en-US": "Codex Board.lnk",
    "zh-CN": "Codex 看板.lnk",
};

function shortcutPath(desktop: string) {
    const existing = Object.values(knownShortcuts)
        .map((name) => join(desktop, name))
        .filter((file) => lstatSync(file, { throwIfNoEntry: false }));
    if (existing.length > 1) throw launcherIssue("shortcutConflict");
    return existing[0] ?? join(desktop, knownShortcuts[getLocale()]);
}

function fileIdentity(file: string) {
    const before = lstatSync(file, { bigint: true });
    if (
        !before.isFile() ||
        before.nlink !== 1n ||
        before.size > 1_048_576n ||
        realpathSync.native(file) !== file
    )
        throw launcherIssue("shortcutConflict");
    const bytes = readFileSync(file);
    const after = lstatSync(file, { bigint: true });
    if (before.dev !== after.dev || before.ino !== after.ino || before.mtimeNs !== after.mtimeNs)
        throw launcherIssue("shortcutConflict");
    const key = sha256([before.dev, before.ino, before.birthtimeNs, sha256(bytes)].join(":"));
    return { key, bytes };
}

function publish(staged: string, destination: string) {
    linkSync(staged, destination);
    unlinkSync(staged);
}

function requireDirectories(desktop: string, store: string) {
    if (!lstatSync(desktop).isDirectory() || realpathSync.native(desktop) !== desktop)
        throw launcherIssue("shortcutConflict");
    mkdirSync(store, { recursive: true, mode: 0o700 });
    if (
        !lstatSync(store).isDirectory() ||
        realpathSync.native(store) !== store ||
        lstatSync(store).dev !== lstatSync(desktop).dev
    )
        throw launcherIssue("shortcutConflict");
}

function withdraw(path: string, previous: string, stage: string, next?: string) {
    const retired = join(stage, "previous.bin");
    renameSync(path, retired);
    try {
        if (fileIdentity(retired).key !== previous) throw launcherIssue("shortcutConflict");
        if (next) publish(next, path);
    } catch (error) {
        try {
            publish(retired, path);
        } catch (cause) {
            throw Object.assign(launcherIssue("bothKept", { path, retired }), { cause });
        }
        throw error;
    }
}

function registration(path: string, store: string, cli: string) {
    if (!lstatSync(path, { throwIfNoEntry: false })) return;
    const key = fileIdentity(path).key;
    const receipt = join(store, `${key}.json`);
    if (!lstatSync(receipt, { throwIfNoEntry: false })) throw launcherIssue("shortcutConflict");
    const record = JSON.parse(fileIdentity(receipt).bytes.toString("utf8"));
    if (record.schema !== 1 || record.path !== path || record.cli !== cli || record.file !== key)
        throw launcherIssue("shortcutConflict");
    return { key, program: record.program };
}

export function manageShortcut(
    action: Action,
    desktop: string,
    store: string,
    cli: string,
    create: (staged: string) => void,
) {
    requireDirectories(desktop, store);
    const path = shortcutPath(desktop);
    const previous = registration(path, store, cli);
    if (previous && action === "install") {
        if (previous.program !== process.execPath) throw launcherIssue("shortcutUpdate");
        return { path };
    }
    if (!previous && action === "uninstall") return { path };
    if (!previous && action === "update") throw launcherIssue("shortcutMissing");
    const stage = mkdtempSync(join(store, "change-"));
    const staged = join(stage, "next.lnk");
    if (action !== "uninstall") {
        create(staged);
        const key = fileIdentity(staged).key;
        writePrivateFile(
            join(store, `${key}.json`),
            JSON.stringify({ schema: 1, path, cli, program: process.execPath, file: key }),
        );
    }
    if (!previous) {
        publish(staged, path);
        return { path };
    }
    withdraw(path, previous.key, stage, action === "update" ? staged : undefined);
    return { path };
}

export function windowsShortcut(action: Action, directory?: string) {
    if (process.platform !== "win32") throw launcherIssue("shortcutPlatform");
    const desktop =
        directory ??
        windowsPowerShell<string>(
            "[Environment]::GetFolderPath('DesktopDirectory') | ConvertTo-Json -Compress",
        );
    if (!/^[a-z]:\\/i.test(desktop)) throw launcherIssue("shortcutDirectory");
    const store = join(directory ?? controlRoot(), "windows-shortcuts");
    const cli = join(outputDir, "bin", "codex-enhancer.js");
    const launch = `"${cli}" official start`;
    return manageShortcut(action, desktop, store, cli, (staged) => {
        windowsPowerShell(`
$file = ${powershellString(staged)}
$program = ${powershellString(process.execPath)}
$arguments = ${powershellString(launch)}
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($file)
$shortcut.TargetPath = $program
$shortcut.Arguments = $arguments
$shortcut.Description = ${powershellString(launcherText("shortcutDescription"))}
$shortcut.Save()
$check = $shell.CreateShortcut($file)
if ($check.TargetPath -ne $program -or $check.Arguments -cne $arguments) { throw ${powershellString(launcherText("shortcutMismatch"))} }
'{}'`);
    });
}
