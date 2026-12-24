import { lstatSync, readdirSync } from "node:fs";
import { dirname } from "node:path";
import { initializeCommandLocale } from "../i18n/command/locale.js";
import { startupIssue, startupText } from "../i18n/command/startup.js";
import { IN_PLACE_ROOT } from "../installer/constants.js";
import { assertSystemPath } from "../installer/in-place/target.js";
import { assertSystemRegistrationClear } from "../installer/in-place/watcher.js";
import {
    acknowledgeLocalDebug,
    exclusiveControl,
    hasLocalDebugConsent,
    requireIsolatedState,
} from "../installer/official/control.js";
import { desktopDialog } from "../installer/official/desktop-dialog.js";
import { desktopFailure } from "../installer/official/desktop-failure.js";
import { runDesktop } from "../installer/official/desktop-setup.js";
import { checkDebugProfile } from "../installer/official/host-integrity.js";
import { macVersions } from "../installer/official/mac-host.js";
import { windowsVersions } from "../installer/official/windows-host.js";
import { fedoraVersions } from "../installer/official-rpm.js";
import { bundledDesktop, outputDir, windowStateDir } from "../installer/paths.js";
import { verifyDesktopFiles, verifyPrivateNode } from "../installer/release/desktop.js";
import { reportCliFailure } from "./report-cli-failure.js";
import {
    officialBoard,
    officialHost,
    serveFromLauncher,
    startOfficialWindow,
} from "./window-controller.js";

const [entry, action, ...rest] = process.argv.slice(2);
const preferLocalDaemon =
    process.platform === "linux" &&
    action === "start" &&
    rest.length === 1 &&
    rest[0] === "--prefer-local-daemon";
const gui =
    entry === "desktop" &&
    (!rest.length || preferLocalDaemon) &&
    (action === "start" || action === "status" || action === "disable");

function requireUnmodifiedInstallation() {
    if (process.platform !== "linux") return;
    assertSystemRegistrationClear();
    if (!lstatSync(IN_PLACE_ROOT, { throwIfNoEntry: false })) return;
    assertSystemPath(IN_PLACE_ROOT, true);
    if (readdirSync(IN_PLACE_ROOT).length) throw startupIssue("legacy");
}

async function detect() {
    requireUnmodifiedInstallation();
    const { build, dataDir } = await officialHost();
    checkDebugProfile(dataDir);
    requireIsolatedState(windowStateDir);
    const version = /\d+\.\d+\.\d+(?:\.\d+)?/.exec(build)?.[0];
    if (!version) throw startupIssue("version");
    return { build, version };
}

const versions = { linux: fedoraVersions, darwin: macVersions, win32: windowsVersions };
async function main() {
    const platform = process.platform;
    if (
        !bundledDesktop ||
        (platform !== "linux" && platform !== "darwin" && platform !== "win32") ||
        process.getuid?.() === 0
    )
        throw startupIssue("launch");
    verifyPrivateNode(process.execPath);
    const { version } = verifyDesktopFiles(dirname(outputDir));
    if (entry === "official" && action === "serve") return serveFromLauncher(rest);
    const targets = versions[platform];
    if (entry === "desktop" && !rest.length && (action === "verify" || action === "detect")) {
        const host = action === "detect" ? (await detect()).version : undefined;
        console.log(JSON.stringify({ version, platform, targets, host }));
        return;
    }
    if (!gui) throw startupIssue("arguments");
    await runDesktop(
        action,
        {
            version,
            targets,
            exclusive: (task) => exclusiveControl("installation", task),
            detect,
            trusted: hasLocalDebugConsent,
            consent: acknowledgeLocalDebug,
            start: () => startOfficialWindow(preferLocalDaemon),
            stop: async () => (await officialBoard()).stopOfficialBoard(),
            dialog: desktopDialog,
        },
        platform,
    ).catch((error: unknown) => {
        desktopDialog(desktopFailure(error, action, version, targets));
        process.exitCode = 1;
    });
}

initializeCommandLocale();
void main().catch((error: unknown) => {
    reportCliFailure(error);
    if (gui)
        desktopDialog({
            title: startupText("failed"),
            text: startupText("reinstall"),
        });
});
