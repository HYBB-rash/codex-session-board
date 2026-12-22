import { lstatSync, readdirSync } from "node:fs";
import { dirname } from "node:path";
import { errorText } from "../error-text.js";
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
const gui =
    entry === "desktop" &&
    !rest.length &&
    (action === "start" || action === "status" || action === "disable");

function requireUnmodifiedInstallation() {
    if (process.platform !== "linux") return;
    assertSystemRegistrationClear();
    if (!lstatSync(IN_PLACE_ROOT, { throwIfNoEntry: false })) return;
    assertSystemPath(IN_PLACE_ROOT, true);
    if (readdirSync(IN_PLACE_ROOT).length)
        throw new Error("检测到旧版系统安装，请先保全和核对旧资料。");
}

async function detect() {
    requireUnmodifiedInstallation();
    const { build, dataDir } = await officialHost();
    checkDebugProfile(dataDir);
    requireIsolatedState(windowStateDir);
    const version = /\d+\.\d+\.\d+(?:\.\d+)?/.exec(build)?.[0];
    if (!version) throw new Error("无法确认官方客户端的版本。");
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
        throw new Error("请用普通用户从已安装的增强版入口打开。");
    verifyPrivateNode(process.execPath);
    const { version } = verifyDesktopFiles(dirname(outputDir));
    if (entry === "official" && action === "serve") return serveFromLauncher(rest);
    const targets = versions[platform];
    if (entry === "desktop" && !rest.length && (action === "verify" || action === "detect")) {
        const host = action === "detect" ? (await detect()).version : undefined;
        console.log(JSON.stringify({ version, platform, targets, host }));
        return;
    }
    if (!gui) throw new Error("无效的增强版启动参数");
    await exclusiveControl("installation", () =>
        runDesktop(
            action,
            {
                version,
                detect,
                trusted: hasLocalDebugConsent,
                consent: acknowledgeLocalDebug,
                start: startOfficialWindow,
                stop: async () => (await officialBoard()).stopOfficialBoard(),
                dialog: desktopDialog,
            },
            platform,
        ),
    ).catch((error: unknown) => showFailure(error, version, targets));
}

function showFailure(error: unknown, version: string, targets: readonly string[]) {
    const reason = errorText(error);
    const notice = /ENOENT.*\/usr\/lib\/chatgpt/.test(reason)
        ? "未找到官方 chatgpt RPM，请先从官方渠道安装并登录。"
        : reason;
    const title = action === "disable" ? "请确认增强已停用" : "未启动 Codex 增强版";
    desktopDialog({
        title,
        text: [
            notice,
            `增强版 ${version} · 已登记的官方版本\n${targets.join("、")}`,
            "如遇版本不兼容，请等待适配或安装新版增强程序。若官方客户端已打开，请先保存工作并完全退出，再从官方图标打开原版。",
        ].join("\n\n"),
    });
    process.exitCode = 1;
}

void main().catch((error: unknown) => {
    reportCliFailure(error);
    if (gui)
        desktopDialog({
            title: "无法启动增强程序",
            text: "请检查安装文件或重新安装增强版。仍可使用官方原版。",
        });
});
