import { desktopIssue, desktopText } from "../../i18n/command/desktop.js";
import { getLocale } from "../../i18n/core.js";
import type { DesktopPrompt } from "./desktop-dialog.js";

export type DesktopAction = "start" | "status" | "disable";
export interface DesktopPorts {
    version: string;
    targets: readonly string[];
    exclusive(task: () => Promise<void>): Promise<void>;
    detect(): Promise<{ build: string; version: string }>;
    trusted(): boolean;
    consent(allow: boolean): void;
    start(): Promise<unknown>;
    stop(): Promise<unknown>;
    dialog(prompt: DesktopPrompt): boolean;
}

type DesktopPlatform = "linux" | "darwin" | "win32";

export function consentText(host: string, enhancer: string, platform: DesktopPlatform) {
    return [
        desktopText("verified", { host, enhancer }),
        desktopText("intro"),
        desktopText("risk"),
        desktopText("upgrades"),
        desktopText(platform),
    ].join("\n\n");
}

export async function runDesktop(
    action: DesktopAction,
    ports: DesktopPorts,
    platform: DesktopPlatform,
) {
    if (action === "disable") return ports.exclusive(() => disable(ports));
    const host = await ports.detect();
    await ports.exclusive(async () => {
        const trusted = ports.trusted();
        const text = consentText(host.version, ports.version, platform);
        if (action === "status") {
            ports.dialog({
                title: trusted ? desktopText("allowed") : desktopText("pending"),
                text: `${text}\n\n${supportedVersions(ports.targets)}`,
            });
            return;
        }
        if (!trusted) {
            if (
                !ports.dialog({
                    title: desktopText("enable"),
                    text,
                    confirm: desktopText("confirm"),
                })
            )
                return;
            if ((await ports.detect()).build !== host.build) throw desktopIssue("changed");
            ports.consent(true);
        }
        await ports.start();
    });
}

export function supportedVersions(targets: readonly string[]) {
    return desktopText("supported", { versions: new Intl.ListFormat(getLocale()).format(targets) });
}

async function disable(ports: DesktopPorts) {
    if (
        !ports.dialog({
            title: desktopText("disable"),
            text: desktopText("retirement"),
            confirm: desktopText("disableAction"),
        })
    )
        return;
    ports.consent(false);
    await ports.stop();
    ports.dialog({ title: desktopText("revoked"), text: desktopText("retirement") });
}
