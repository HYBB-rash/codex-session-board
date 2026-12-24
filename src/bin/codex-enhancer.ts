#!/usr/bin/env node

import { resolve } from "node:path";
import { desktopWorldSource } from "../extensions/desktop/world-source.js";
import { cliIssue, cliText } from "../i18n/command/cli.js";
import { initializeCommandLocale } from "../i18n/command/locale.js";
import {
    acknowledgeLocalDebug,
    exclusiveControl,
    requireTrustedDevice,
} from "../installer/official/control.js";
import { officialStatus } from "../installer/official/launch.js";
import { windowStateDir } from "../installer/paths.js";
import { releasePlatform, releasePlatforms } from "../installer/release/manifest.js";
import { packageRelease } from "../installer/release/package.js";
import { reportCliFailure } from "./report-cli-failure.js";
import {
    officialBoard,
    officialHost,
    serveFromLauncher,
    startOfficialWindow,
} from "./window-controller.js";

const command = process.argv[2];

async function officialCheck(): Promise<object> {
    requireTrustedDevice();
    const { evaluate, sidebarContext, withOfficialAttachment } = await import(
        "../installer/official/attach.js"
    );
    return withOfficialAttachment(undefined, async ({ connection, port, page }) => {
        const window = await evaluate<{ ready: string; bridge: boolean }>(
            connection,
            `({ ready: document.readyState, bridge: typeof window.electronBridge === "object" })`,
        );
        const context = await sidebarContext(connection);
        return {
            port,
            page: { id: page.id, url: page.url },
            window,
            signedIn: Boolean(context.accountId && context.userId),
            sectionCount: context.sections.length,
            hosts: Object.keys(context.remoteHostNames ?? {}),
        };
    });
}

async function officialCloudProbe(args: readonly string[]): Promise<object> {
    requireTrustedDevice();
    if (args.length) throw cliIssue("probeArguments");
    const receiptDirectory =
        process.platform === "linux"
            ? resolve(
                  (await import("../installer/official/linux-install.js")).linuxOfficialRoot,
                  "state/window-v2/official",
              )
            : undefined;
    const { sidebarContext, withOfficialAttachment, evaluate } = await import(
        "../installer/official/attach.js"
    );
    return withOfficialAttachment(
        undefined,
        async ({ connection }) => {
            const context = await sidebarContext(connection);
            return evaluate(
                connection,
                desktopWorldSource({
                    kind: "cloud",
                    action: "client-probe",
                    accountId: context.accountId,
                    userId: context.userId,
                }),
            );
        },
        undefined,
        receiptDirectory,
    );
}

const officialRoutes: Record<string, (args: readonly string[]) => unknown> = {
    start: () => startOfficialWindow(),
    "trust-local": () => acknowledgeLocalDebug(true),
    "untrust-local": () => acknowledgeLocalDebug(false),
    async "install-launcher"() {
        await officialHost();
        const { installLauncher } = await import("../installer/official/launcher.js");
        return exclusiveControl("installation", async () => installLauncher());
    },
    async "update-launcher"() {
        if (process.platform !== "win32") throw cliIssue("windowsOnly");
        await officialHost();
        const { windowsShortcut } = await import("../installer/official/windows-shortcut.js");
        return exclusiveControl("installation", async () => windowsShortcut("update"));
    },
    async "uninstall-launcher"() {
        if (process.platform !== "win32") throw cliIssue("removeOwned");
        const { windowsShortcut } = await import("../installer/official/windows-shortcut.js");
        return exclusiveControl("installation", async () => windowsShortcut("uninstall"));
    },
    async status() {
        const { boardStatus } = await officialBoard();
        return { app: await officialStatus(), board: await boardStatus() };
    },
    async stop() {
        const board = await (await officialBoard()).stopOfficialBoard();
        return {
            stopped: { board, app: false },
            notice: cliText("closePort"),
        };
    },
    check: officialCheck,
    probe: officialCloudProbe,
};
const officialUsage = Object.keys(officialRoutes).join("|");

function dispatchOfficial(action: string, args: readonly string[]) {
    const run = Object.hasOwn(officialRoutes, action) && officialRoutes[action];
    if (!run || args.length) throw cliIssue("officialUsage", { commands: officialUsage });
    return run(args);
}

async function runOfficial(args: readonly string[]): Promise<void> {
    const [action = "status", ...rest] = args;
    if (action === "serve") return serveFromLauncher(rest);
    if (process.platform === "linux" && action === "desktop") {
        const [mode, ...links] = rest;
        if (mode !== "start" || links.length) throw cliIssue("invalidEntry");
        const { runLinuxDesktopEntry } = await import("../installer/official/linux-command.js");
        return runLinuxDesktopEntry(mode, links);
    }
    if (!["linux", "darwin", "win32"].includes(process.platform)) throw cliIssue("unsupported");
    const result =
        process.platform === "linux"
            ? await (await import("../installer/official/linux-command.js")).linuxOfficialCommand(
                  args,
                  dispatchOfficial,
              )
            : await dispatchOfficial(action, rest);
    if (result !== undefined)
        console.log(JSON.stringify(result, null, action === "stop" ? undefined : 2));
}

async function runMigration(command: "task-migration" | "archive-migration") {
    const { migrationRequest } = await import("../extensions/migration-requests.js");
    const [action, confirm, extra] = process.argv.slice(3);
    const path = `/api/${command}/${action}`;
    const migration = migrationRequest(path);
    if (
        !migration ||
        extra ||
        (migration.method === "GET" ? confirm : !/^[\da-f]{64}$/.test(confirm ?? ""))
    )
        throw cliIssue("migrationUsage", {
            command,
            action: command === "archive-migration" ? "apply|rollback" : "apply",
        });
    const { connectBoard } = await import("../compat/client.js");
    const board = await connectBoard(windowStateDir);
    const result = await board.request(path, migration.method === "GET" ? undefined : { confirm });
    console.log(JSON.stringify(result, null, 2));
}

const commands: Record<string, () => void | Promise<void>> = {
    async detect() {
        console.log(JSON.stringify(await officialHost()));
    },
    install: () => runOfficial(["install-launcher", ...process.argv.slice(3)]),
    start: () => runOfficial(["start", ...process.argv.slice(3)]),
    launch: () => runOfficial(["start", ...process.argv.slice(3)]),
    status: () => runOfficial(["status", ...process.argv.slice(3)]),
    stop: () => runOfficial(["stop", ...process.argv.slice(3)]),
    official: () => runOfficial(process.argv.slice(3)),
    "task-migration": () => runMigration("task-migration"),
    "archive-migration": () => runMigration("archive-migration"),
    package() {
        const [version, directory, target] = process.argv.slice(3);
        if (!version || !directory) throw cliIssue("packageArguments");
        const platform = target
            ? releasePlatforms.find((value) => value === target)
            : releasePlatform();
        if (!platform) throw cliIssue("packageTarget", { target: String(target) });
        console.log(JSON.stringify(packageRelease(version, directory, platform)));
    },
};

async function main() {
    if (
        process.argv
            .slice(2)
            .some((arg) =>
                ["--copy", "--in-place", "in-place-check", "purge-in-place-data"].includes(arg),
            ) ||
        ["uninstall", "update", "rollback"].includes(command ?? "")
    )
        throw cliIssue("retired");
    if (command && Object.hasOwn(commands, command)) return commands[command]?.();
    console.log(cliText("usage", { commands: officialUsage }));
    process.exitCode = command ? 1 : 0;
}

initializeCommandLocale();
void main().catch(reportCliFailure);
