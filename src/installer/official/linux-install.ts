import {
    linkSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmdirSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { linuxIssue } from "../../i18n/command/linux.js";
import { linuxUserRoot } from "../desktop-layout.js";
import { inPlaceStatus } from "../in-place/index.js";
import { requireCompatibleRpm } from "../in-place/target.js";
import { officialBinary } from "../official-rpm.js";
import { verifyRelease } from "../release/manifest.js";
import { releasePointer, selectRelease } from "../release/store.js";
import { evaluate, withOfficialAttachment } from "./attach.js";
import { exclusiveControl, requireIsolatedState, requireTrustedDevice } from "./control.js";
import { linuxDesktopEntry, linuxEnhancedId, previousLinuxDesktopEntry } from "./linux-entry.js";
import { linuxDesktopProcesses } from "./linux-process.js";

const { XDG_DATA_HOME: xdg } = process.env;
const data = xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".local/share");
export const linuxOfficialRoot = linuxUserRoot();
const applications = join(data, "applications");
const state = join(linuxOfficialRoot, "state");
const store = join(state, "releases");
const enhanced = join(applications, `${linuxEnhancedId}.desktop`);

function launcherPath(id: string) {
    return join(store, id, "dist", "bin", "codex-enhancer.js");
}

function entry(id: string) {
    return linuxDesktopEntry(launcherPath(id), () => linuxIssue("invalidPath"));
}

function previousEntry(id: string, contents: string) {
    const cli = launcherPath(id);
    return (
        contents === previousLinuxDesktopEntry(cli) ||
        contents === previousLinuxDesktopEntry(cli, "applications-development")
    );
}

function ownedEntry(file = enhanced) {
    const info = lstatSync(file, { bigint: true, throwIfNoEntry: false });
    if (!info) return null;
    if (
        info.isFile() &&
        info.nlink === 1n &&
        info.uid === BigInt(process.getuid?.() ?? -1) &&
        realpathSync.native(file) === file
    ) {
        const contents = readFileSync(file, "utf8");
        const id = /\/releases\/([a-f0-9]{64})\/dist\/bin\/codex-enhancer\.js/.exec(contents)?.[1];
        if (id) {
            const current = contents === entry(id);
            if (current || previousEntry(id, contents))
                return { id, dev: info.dev, ino: info.ino, current };
        }
    }
    throw linuxIssue("custom", { path: enhanced });
}

function replaceOwned(
    current: NonNullable<ReturnType<typeof ownedEntry>>,
    previous: string,
    publish: () => void,
) {
    renameSync(enhanced, previous);
    try {
        const moved = ownedEntry(previous);
        if (moved?.id !== current.id || moved.dev !== current.dev || moved.ino !== current.ino)
            throw linuxIssue("replaced");
        publish();
    } catch (error) {
        try {
            linkSync(previous, enhanced);
        } catch (cause) {
            throw Object.assign(linuxIssue("conflict", { enhanced, previous }), { cause });
        }
        unlinkSync(previous);
        throw error;
    }
    unlinkSync(previous);
}

function publishEntry(id: string | null) {
    const current = ownedEntry();
    if (current === null ? id === null : current.id === id && current.current) return;
    const stage = mkdtempSync(join(applications, ".codex-enhancer-"));
    const previous = join(stage, "previous");
    const next = join(stage, "next");
    const publish = () => {
        if (id) linkSync(next, enhanced);
    };
    try {
        if (id) writeFileSync(next, entry(id), { flag: "wx", mode: 0o644, flush: true });
        if (current) replaceOwned(current, previous, publish);
        else publish();
    } finally {
        if (id && lstatSync(next, { throwIfNoEntry: false })) unlinkSync(next);
        if (!lstatSync(previous, { throwIfNoEntry: false })) rmdirSync(stage);
    }
}

function requireEnhancedExit() {
    if (
        linuxDesktopProcesses(officialBinary).some(({ args }) =>
            args.includes(`--class=${linuxEnhancedId}`),
        )
    )
        throw linuxIssue("quitEnhanced");
}

function requireRuntime(candidate: string) {
    requireIsolatedState(join(state, "window-v2"));
    if (inPlaceStatus().kind !== "not-installed") throw linuxIssue("legacy");
    requireCompatibleRpm();
    verifyRelease(candidate, "linux-official");
}

export function installLinuxLauncher(candidate: string) {
    requireEnhancedExit();
    ownedEntry();
    requireRuntime(candidate);
    mkdirSync(applications, { recursive: true });
    mkdirSync(store, { recursive: true, mode: 0o700 });
    if (realpathSync.native(store) !== store || realpathSync.native(applications) !== applications)
        throw linuxIssue("redirected");
    selectRelease(candidate, store);
    const selected = releasePointer(store);
    if (!selected) throw linuxIssue("runtime");
    verifyRelease(join(store, selected.current), "linux-official", selected.current);
    publishEntry(selected.current);
    return { path: enhanced };
}

const receiptDirectory = join(state, "window-v2", "official");
function stoppedRuntime() {
    const [host, ...others] = linuxDesktopProcesses(officialBinary);
    const entry = ownedEntry();
    const active = releasePointer(store);
    if (
        !host ||
        others.length ||
        !host.args.includes(`--class=${linuxEnhancedId}`) ||
        !entry ||
        !active ||
        realpathSync.native(store) !== store ||
        lstatSync(join(receiptDirectory, "board.json"), { throwIfNoEntry: false }) ||
        lstatSync(join(receiptDirectory, "stop-request.json"), { throwIfNoEntry: false })
    )
        throw linuxIssue("stop");
    for (const id of new Set([entry.id, active.current]))
        verifyRelease(join(store, id), "linux-official", id);
    return { pid: host.pid, entry, active };
}

async function switchStoppedRuntime(candidate: string) {
    requireTrustedDevice();
    requireRuntime(candidate);
    const before = stoppedRuntime();
    return withOfficialAttachment(
        before.pid,
        async ({ connection, current }) => {
            const { requireVacantWindow } = await import("./board.js");
            await requireVacantWindow(connection);
            const retired = await evaluate<boolean>(
                connection,
                "window.__officialBridgeInstalled === false && !window.__officialBridgeStop && !window.__officialBridgeHost",
            );
            requireTrustedDevice();
            requireIsolatedState(join(state, "window-v2"));
            const after = stoppedRuntime();
            if (
                retired !== true ||
                after.pid !== before.pid ||
                after.entry.ino !== before.entry.ino ||
                after.entry.dev !== before.entry.dev ||
                after.entry.id !== before.entry.id ||
                after.active.current !== before.active.current ||
                after.active.previous !== before.active.previous ||
                !current()
            )
                throw linuxIssue("active");
            return selectRelease(candidate, store).version;
        },
        undefined,
        receiptDirectory,
    );
}

export function updateStoppedLinuxRuntime(candidate: string) {
    return exclusiveControl("start", () =>
        exclusiveControl("controller", () => switchStoppedRuntime(candidate)),
    );
}

export function uninstallLinuxLauncher(): void {
    requireEnhancedExit();
    publishEntry(null);
}
