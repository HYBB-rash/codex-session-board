import { execFile, execFileSync } from "node:child_process";
import { fedoraUpdateModules } from "../../extensions/client-updates.js";
import { updatesText } from "../../i18n/command/updates.js";
import { getLocale } from "../../i18n/core.js";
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
            `--app-name=${updatesText("app")}`,
            `--icon=${linuxHostIcon}`,
            "--expire-time=30000",
            updatesText("title"),
            message,
        ],
        { timeout: 2500, env: officialEnvironment() },
        () => {},
    );
}

function version(name: string) {
    return /^chatgpt-(\d+\.\d+\.\d+)-1\.x86_64$/.exec(name)?.[1];
}

type Advice = "pending" | "recheck" | "unsupported";

function advice(previous: string, current?: string): { kind: Advice; message: string } {
    const support = updatesText("supported", {
        versions: new Intl.ListFormat(getLocale()).format(fedoraVersions),
    });
    if (!current)
        return {
            kind: "pending",
            message: [updatesText("pending", { previous }), support].join("\n"),
        };
    const kind = fedoraVersions.includes(current) ? "recheck" : "unsupported";
    return {
        kind,
        message: [updatesText("changed", { previous, current }), updatesText(kind), support].join(
            "\n",
        ),
    };
}

export function clientUpdateNotice(
    build: string | undefined,
    read = installedPackage,
    notify: (message: string, kind: Advice) => void = announce,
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
        const { message, kind } = advice(previous, changed);
        notify(message, kind);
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
