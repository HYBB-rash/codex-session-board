import { execFileSync, spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { linuxIssue, linuxText } from "../../i18n/command/linux.js";
import { updatesText } from "../../i18n/command/updates.js";
import { outputDir, root } from "../paths.js";
import { verifyRelease } from "../release/manifest.js";
import { releasePointer, selectRelease } from "../release/store.js";
import { exclusiveControl } from "./control.js";
import {
    installLinuxLauncher,
    linuxOfficialRoot,
    uninstallLinuxLauncher,
    updateStoppedLinuxRuntime,
} from "./linux-install.js";

const directory = join(linuxOfficialRoot, "state");
const store = join(directory, "releases");
const cliPath = "dist/bin/codex-enhancer.js";
const installedRuntime = root === linuxOfficialRoot && dirname(outputDir) !== root;

function runChild(program: string, argv: string[]) {
    const result = spawnSync(program, argv, { stdio: "inherit" });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
}

function selectedRelease() {
    const pointer = releasePointer(store);
    if (!pointer) throw linuxIssue("installFirst");
    const release = join(store, pointer.current);
    verifyRelease(release, "linux-official", pointer.current);
    return release;
}

function update(candidate: string | undefined) {
    if (!candidate) throw linuxIssue("missingUpdate");
    const directory = resolve(candidate);
    const manifest = verifyRelease(directory, "linux-official");
    installLinuxLauncher(directory);
    return manifest.version;
}

function rollback() {
    const previous = releasePointer(store)?.previous;
    if (previous) verifyRelease(join(store, previous), "linux-official", previous);
    return selectRelease(null, store).version;
}

const managementRoutes: Record<string, { count: number; run: (arg?: string) => unknown }> = {
    "install-launcher": { count: 0, run: () => installLinuxLauncher(dirname(outputDir)) },
    "uninstall-launcher": { count: 0, run: uninstallLinuxLauncher },
    update: { count: 1, run: update },
    rollback: { count: 0, run: rollback },
};

export async function linuxOfficialCommand(
    argv: readonly string[],
    common: (action: string, args: readonly string[]) => unknown,
): Promise<unknown> {
    if (process.arch !== "x64" || process.getuid?.() === 0) throw linuxIssue("fedoraOnly");
    const [action = "status", ...args] = argv;
    const [candidate, option] = args;
    if (action === "update" && args.length === 2 && candidate && option === "--keep-window")
        return exclusiveControl("installation", () =>
            updateStoppedLinuxRuntime(resolve(candidate)),
        );
    const management = Object.hasOwn(managementRoutes, action)
        ? managementRoutes[action]
        : undefined;
    if (management && args.length === management.count)
        return exclusiveControl("installation", async () => management.run(args[0]));
    if (
        args.length ||
        management ||
        action === "serve" ||
        action === "open-original" ||
        action.startsWith("-")
    )
        throw linuxIssue("invalidArguments");
    if (["trust-local", "untrust-local", "probe"].includes(action)) return common(action, args);
    const active = selectedRelease();
    if (installedRuntime && dirname(outputDir) === active) return common(action, args);
    return runChild(process.execPath, [join(active, cliPath), "official", action, ...args]);
}

export function isDesktopUrl(value: string) {
    return /^(codex|codex-browser-sidebar|https?|file):/i.test(value) || value.startsWith("/");
}

export function runLinuxDesktopEntry(action: string, args: readonly string[]): void {
    const result = spawnSync(
        process.execPath,
        [join(outputDir, "bin", "codex-enhancer.js"), "official", action, ...args],
        { encoding: "utf8" },
    );
    if (result.error) throw result.error;
    if (result.status === 0) return;
    const message = result.stderr.trim() || linuxText("quit");
    console.error(message);
    process.exitCode = 1;
    try {
        execFileSync(
            "/usr/bin/notify-send",
            [`--app-name=${updatesText("app")}`, "Codex", message],
            {
                stdio: "ignore",
                timeout: 2000,
            },
        );
    } catch {
        return;
    }
}
