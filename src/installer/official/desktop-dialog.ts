import { spawnSync } from "node:child_process";
import { desktopText } from "../../i18n/command/desktop.js";
import { officialEnvironment } from "./host-integrity.js";
import { powershellPath, powershellString, windowsCommand } from "./windows.js";

export interface DesktopPrompt {
    title: string;
    text: string;
    confirm?: string;
}
const appleScript = `on run argv
set dismissLabel to item 1 of argv
set heading to item 2 of argv
set bodyText to item 3 of argv
if (count of argv) is 4 then
    set choice to item 4 of argv
    set reply to display dialog bodyText with title heading buttons {dismissLabel, choice} default button 1 cancel button 1
    if button returned of reply is choice then return "yes"
else
    display dialog bodyText with title heading buttons {dismissLabel} default button 1
end if
end run`;

export function dialogCommand(
    { title, text, confirm }: DesktopPrompt,
    platform = process.platform,
) {
    const dismiss = desktopText(confirm ? "cancel" : "ok");
    if (platform === "linux")
        return {
            program: "/usr/bin/zenity",
            args: [
                confirm ? "--question" : "--info",
                "--no-markup",
                "--width=480",
                `--title=${title}`,
                `--text=${text}`,
                ...(confirm
                    ? ["--default-cancel", `--cancel-label=${dismiss}`, `--ok-label=${confirm}`]
                    : [`--ok-label=${dismiss}`]),
            ],
        };
    if (platform === "darwin")
        return {
            program: "/usr/bin/osascript",
            args: ["-e", appleScript, "--", dismiss, title, text, ...(confirm ? [confirm] : [])],
        };
    const prompt = confirm ? `${text}\n\n${desktopText("yes", { action: confirm })}` : text;
    const kind = confirm ? "'YesNo','Question','Button2'" : "'OK','Information','Button1'";
    const script = `$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationFramework
$result=[System.Windows.MessageBox]::Show(${powershellString(prompt)},${powershellString(title)},${kind})
if ($result -eq 'Yes') { 'yes' }`;
    return {
        program: powershellPath(),
        args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", windowsCommand(script)],
    };
}

export function desktopDialog(prompt: DesktopPrompt) {
    const { program, args } = dialogCommand(prompt);
    const result = spawnSync(program, args, {
        encoding: "utf8",
        windowsHide: true,
        env: officialEnvironment(),
    });
    if (result.error) throw result.error;
    return Boolean(
        prompt.confirm &&
            result.status === 0 &&
            (process.platform === "linux" || result.stdout.trim() === "yes"),
    );
}
