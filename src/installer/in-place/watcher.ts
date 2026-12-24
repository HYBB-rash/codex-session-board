import { lstatSync, readFileSync, rmSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { hostCheckIssue } from "../../i18n/command/hostCheck.js";
import { commandCause } from "../../i18n/command/issues.js";
import { rpmCheckText } from "../../i18n/command/rpmCheck.js";
import { sha256 } from "../file-hash.js";
import { rejectedVersion, safeFault } from "../official/proof.js";
import { atomicWrite } from "../system-files.js";

const systemUserUnits = "/etc/systemd/user";
const serviceName = "codex-enhancer-upgrade-check.service";
const pathName = "codex-enhancer-upgrade-check.path";
const targets = {
    [serviceName]: ["default.target", "graphical-session.target"],
    [pathName]: ["default.target"],
};

function watcherUnit(unit: keyof typeof targets, lines: string[]): [string, string] {
    const install = ["", "[Install]", `WantedBy=${targets[unit].join(" ")}`, ""];
    return [join(systemUserUnits, unit), [...lines, ...install].join("\n")];
}

function unitPath(value: string): string {
    if (
        !isAbsolute(value) ||
        value !== value.trim() ||
        [...value].some((character) => character.charCodeAt(0) < 32)
    ) {
        throw hostCheckIssue("absolute");
    }
    return value.replaceAll("%", "%%");
}

export function systemWatcherFiles(commands: {
    node: string;
    cli: string;
    watch: string;
}): ReadonlyMap<string, string> {
    const node = JSON.stringify(unitPath(commands.node));
    const cli = JSON.stringify(unitPath(commands.cli));
    const directory = unitPath(commands.watch);
    if (directory.endsWith("\\")) throw hostCheckIssue("continuation");
    return new Map([
        watcherUnit(serviceName, [
            "[Unit]",
            "Description=Check the Codex Enhancer in-place installation",
            "StartLimitIntervalSec=0",
            "",
            "[Service]",
            "Type=oneshot",
            `ExecStart=:${node} ${cli} in-place-check`,
            "Restart=on-failure",
            "RestartSec=15s",
        ]),
        watcherUnit(pathName, [
            "[Unit]",
            "Description=Watch the Codex Desktop installation directory",
            "",
            "[Path]",
            `PathChanged=${directory}`,
            `Unit=${serviceName}`,
        ]),
    ]);
}

export function systemWatcherLinks(): ReadonlyMap<string, string> {
    return new Map(
        Object.entries(targets).flatMap(([unit, wantedBy]) =>
            wantedBy.map((target) => [
                join(systemUserUnits, `${target}.wants`, unit),
                `../${unit}`,
            ]),
        ),
    );
}

export function assertSystemRegistrationClear(): void {
    const files = Object.keys(targets).map((unit) => join(systemUserUnits, unit));
    for (const file of [...files, ...systemWatcherLinks().keys()]) {
        if (lstatSync(file, { throwIfNoEntry: false }))
            throw hostCheckIssue("watcher", { path: file });
    }
}

export interface InPlaceUpgradeNotice {
    kind: "loader-replaced" | "incompatible" | "unverifiable" | "upgrade-required";
    fingerprint: string;
    message: string;
}

export type InPlaceWatchStatus =
    | { kind: "ready" }
    | { kind: "not-installed" }
    | InPlaceUpgradeNotice;

export function watchCause(error: unknown) {
    const command = commandCause(error);
    if (command) return JSON.stringify(command);
    const version = rejectedVersion(error);
    if (safeFault(error) === "package") return JSON.stringify(["rejected", version]);
    return error instanceof Error ? error.message : String(error);
}

export function incompatibleBuild(
    version: string | undefined,
    error: unknown,
): InPlaceUpgradeNotice {
    const reason = error instanceof Error ? error.message : String(error);
    return {
        kind: "incompatible",
        fingerprint: sha256(`${version}\n${watchCause(error)}`),
        message: rpmCheckText("disabled", { version: version ?? rpmCheckText("unknown"), reason }),
    };
}

function lastNotice(file: string): Pick<InPlaceUpgradeNotice, "kind" | "fingerprint"> | undefined {
    try {
        const stored = JSON.parse(
            readFileSync(file, "utf8"),
        ) as Partial<InPlaceUpgradeNotice> | null;
        if (typeof stored?.kind === "string" && typeof stored.fingerprint === "string")
            return { kind: stored.kind, fingerprint: stored.fingerprint };
        return undefined;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError)
            return undefined;
        throw error;
    }
}

export async function checkInPlaceUpgrade(
    privateDirectory: string,
    inspect: () => InPlaceWatchStatus | Promise<InPlaceWatchStatus>,
    notify: (notice: InPlaceUpgradeNotice) => void | Promise<void>,
): Promise<{ status: InPlaceWatchStatus; notified: boolean }> {
    const status = await inspect();
    const receipt = join(privateDirectory, "upgrade-watch.json");
    if (status.kind === "ready" || status.kind === "not-installed") {
        rmSync(receipt, { force: true });
        return { status, notified: false };
    }
    const previous = lastNotice(receipt);
    const { kind, fingerprint } = status;
    if (previous?.kind === kind && previous.fingerprint === fingerprint)
        return { status, notified: false };
    await notify(status);
    atomicWrite(receipt, { kind, fingerprint });
    return { status, notified: true };
}
