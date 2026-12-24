import { execFile, execFileSync } from "node:child_process";
import { fedoraUpdateModules } from "../../extensions/client-updates.js";
import { fedoraVersions, officialLauncher } from "../official-rpm.js";
import { bundledDesktop } from "../paths.js";
import { officialEnvironment } from "./host-integrity.js";
import { linuxHostIcon } from "./linux-entry.js";

function installedPackage() {
    return execFileSync("/usr/bin/rpm", ["-qf", "--qf", "%{NEVRA}", officialLauncher], {
        encoding: "utf8",
        timeout: 1500,
        env: { PATH: "/usr/bin:/bin", LC_ALL: "C" },
        stdio: "pipe",
    }).trim();
}

function announce(message: string) {
    execFile(
        "/usr/bin/notify-send",
        [
            "--app-name=Codex 增强版",
            `--icon=${linuxHostIcon}`,
            "--expire-time=30000",
            "官方客户端更新与看板兼容性",
            message,
        ],
        { timeout: 2500, env: officialEnvironment() },
        () => {},
    );
}

function version(name: string) {
    return /^chatgpt-(\d+\.\d+\.\d+)-1\.x86_64$/.exec(name)?.[1];
}

function advice(previous: string, current?: string) {
    const support = `已登记的官方版本包括 ${fedoraVersions.join("、")}`;
    if (!current)
        return `官方更新已就绪。当前版本为 ${previous}，更新目标尚无法确认。\n若依赖看板，建议暂缓重启并确认兼容性。你仍可使用官方升级按钮。\n${support}`;
    const next = fedoraVersions.includes(current)
        ? "请保存工作并完全退出，从增强版重新打开以核验新安装。"
        : "该版本尚未适配。请保存工作并完全退出，暂时使用原版，等待增强版更新。";
    return `官方客户端已从 ${previous} 变为 ${current}。\n${next}\n${support}`;
}

export function clientUpdateNotice(
    build: string | undefined,
    read = installedPackage,
    notify = announce,
) {
    const previous = version(build?.split(":")[0] ?? "");
    let sent = false;
    return (source: "ready" | "retired") => {
        if (sent || !previous || !fedoraVersions.includes(previous)) return;
        if (source === "ready" && !fedoraUpdateModules.has(previous)) return;
        let current: string | undefined;
        try {
            current = version(read());
        } catch {
            current = undefined;
        }
        const changed = current && current !== previous ? current : undefined;
        if (!changed && source === "retired") return;
        sent = true;
        notify(advice(previous, changed));
    };
}

export function desktopUpdates(build: string | undefined) {
    if (!bundledDesktop || process.platform !== "linux") return;
    const alert = clientUpdateNotice(build);
    return {
        ready: () => alert("ready"),
        retired(reason: string | undefined) {
            if (
                reason === "host-identity" ||
                reason === "package-identity" ||
                reason === "process-image"
            )
                alert("retired");
        },
    };
}
