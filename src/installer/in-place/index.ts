import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { rpmActionIssue, rpmActionText } from "../../i18n/command/rpmAction.js";
import { IN_PLACE_APP, IN_PLACE_ROOT, inPlaceLoader } from "../constants.js";
import { sha256 } from "../file-hash.js";
import { inPlaceReleaseStore, inPlaceUserDirectory } from "../paths.js";
import { assertRemovalSafe } from "../protected-data.js";
import { verifyRelease } from "../release/manifest.js";
import { activeRelease, needsRuntimeUpgrade, selectRelease } from "../release/store.js";
import { hasRetiredRenderer } from "../startup-archive.js";
import { linuxAppPids, syncPath } from "../system-files.js";
import {
    type ArchiveTransaction,
    archivePosition,
    assertBackup,
    cleanArchiveStage,
    commitArchive,
    discardArchiveBackup,
    prepareArchive,
    restagePreparedArchive,
    restoreArchive,
    upgradeNativeArchive,
    writeInstallationReceipt,
} from "./archive.js";
import { notifyInPlace, readRuntimeFile } from "./bootstrap.js";
import {
    type InPlaceInstallation,
    inPlaceTransaction,
    newInstallation,
    readInPlaceInstallation,
} from "./receipt.js";
import {
    assertSystemRegistrationClear,
    configureWatcher,
    installControl,
    needsControlUpgrade,
    reloadUserWatchers,
} from "./registration.js";
import {
    assertCompatibleExecutables,
    assertOriginalRpmRecorded,
    assertRpmUpgrade,
    assertSystemPath,
    inspectStockArchive,
    readInPlaceBuildVersion,
    requireCompatibleRpm,
} from "./target.js";
import {
    checkInPlaceUpgrade,
    type InPlaceWatchStatus,
    incompatibleBuild,
    watchCause,
} from "./watcher.js";

const rpmLock = "/usr/lib/sysimage/rpm/.rpm.lock";
const receiptStage = /^\.receipt-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function refreshWatchers(enabled: boolean): void {
    for (const warning of reloadUserWatchers(enabled)) console.error(warning);
}

function assertStopped(): void {
    const running = linuxAppPids(IN_PLACE_APP, "system");
    if (running.length) throw rpmActionIssue("running", { pids: running.join(", ") });
}

function assertRpmWriteAccess(): void {
    if (process.platform !== "linux" || process.arch !== "x64") throw rpmActionIssue("platform");
    if (process.getuid?.() !== 0) throw rpmActionIssue("admin");
}

function withRpmLock<Result>(
    change: () => Result,
    options: { shared: true } | { shared?: false; requiresStopped?: boolean } = {},
): Result {
    if (!options.shared) assertRpmWriteAccess();
    assertSystemPath(rpmLock, false);
    const access = options.shared ? fs.constants.O_RDONLY : fs.constants.O_RDWR;
    const fd = fs.openSync(rpmLock, access | fs.constants.O_NOFOLLOW);
    const previousMask = options.shared ? null : process.umask(0o022);
    try {
        const lock = options.shared ? ["-s", "-w", "25"] : ["-x", "-n", "-E", "75"];
        try {
            execFileSync("/usr/bin/flock", ["--fcntl", ...lock, "3"], {
                stdio: ["ignore", "ignore", "pipe", fd],
            });
        } catch (error) {
            if (!options.shared && (error as { status?: number }).status === 75)
                throw rpmActionIssue("busy");
            throw error;
        }
        if (!options.shared && options.requiresStopped !== false) assertStopped();
        return change();
    } finally {
        if (previousMask !== null) process.umask(previousMask);
        fs.closeSync(fd);
    }
}

function stockMatches(installation: InPlaceInstallation): boolean {
    const observed = inspectStockArchive();
    return (
        observed.kind === "stock" &&
        observed.package === installation.package &&
        observed.sha256 === installation.original.sha256 &&
        observed.entry === installation.entry
    );
}

function cleanInstallation(installation: InPlaceInstallation): void {
    const transaction = inPlaceTransaction(installation);
    configureWatcher(false);
    refreshWatchers(false);
    cleanArchiveStage(transaction);
    discardArchiveBackup(transaction, installation.original);
    for (const name of ["state", "control", ".control-stage"])
        fs.rmSync(path.join(IN_PLACE_ROOT, name), { recursive: true, force: true });
    for (const name of fs.readdirSync(IN_PLACE_ROOT)) {
        if (receiptStage.test(name)) fs.unlinkSync(path.join(IN_PLACE_ROOT, name));
    }
    fs.unlinkSync(transaction.receipt);
    syncPath(IN_PLACE_ROOT);
    if (fs.readdirSync(IN_PLACE_ROOT).length === 0) {
        fs.rmdirSync(IN_PLACE_ROOT);
        syncPath(path.dirname(IN_PLACE_ROOT));
    }
}

function resetPreparation(installation: InPlaceInstallation): void {
    if (!stockMatches(installation)) throw rpmActionIssue("changed");
    const transaction = inPlaceTransaction(installation);
    cleanArchiveStage(transaction);
    const backup = fs.lstatSync(transaction.backup, { throwIfNoEntry: false });
    if (backup) {
        assertSystemPath(transaction.backup, false);
        fs.unlinkSync(transaction.backup);
        syncPath(path.dirname(transaction.backup));
    }
}

function unregisteredReceiptStages(): string[] {
    assertSystemRegistrationClear();
    if (!fs.lstatSync(IN_PLACE_ROOT, { throwIfNoEntry: false })) return [];
    assertSystemPath(IN_PLACE_ROOT, true);
    return fs.readdirSync(IN_PLACE_ROOT).map((name) => {
        if (!receiptStage.test(name)) throw rpmActionIssue("record");
        const staging = path.join(IN_PLACE_ROOT, name);
        assertSystemPath(staging, false);
        return staging;
    });
}

function prepareInstaller(): InPlaceInstallation {
    const compatible = requireCompatibleRpm();
    const remnants = unregisteredReceiptStages();
    fs.mkdirSync(IN_PLACE_ROOT, { mode: 0o755, recursive: true });
    fs.chmodSync(IN_PLACE_ROOT, 0o755);
    for (const file of remnants) fs.unlinkSync(file);
    syncPath(path.dirname(IN_PLACE_ROOT));
    const installation = newInstallation({
        package: compatible.package,
        version: compatible.build.codexVersion,
        entry: compatible.build.archive.main,
        original: compatible.archive,
    });
    writeInstallationReceipt(inPlaceTransaction(installation).receipt, installation);
    return installation;
}

type PreparedInstallation = Exclude<InPlaceInstallation, { phase: "preparing" }>;

function upgradeRuntime(
    transaction: ArchiveTransaction,
    installation: PreparedInstallation,
    candidate: string,
) {
    verifyRelease(candidate, "in-place");
    assertRpmUpgrade(transaction.archive, installation);
    assertBackup(transaction.backup, installation.original);
    if (needsControlUpgrade() || needsRuntimeUpgrade(inPlaceReleaseStore())) assertStopped();
    installControl(candidate);
    upgradeNativeArchive(transaction, installation, inPlaceLoader(), assertStopped);
    return selectRelease(candidate, inPlaceReleaseStore()).version;
}

function resumePreparation(
    transaction: ArchiveTransaction,
    installation: PreparedInstallation,
): PreparedInstallation {
    assertRpmUpgrade(transaction.archive, installation);
    if (archivePosition(transaction, installation) === "original")
        restagePreparedArchive(transaction, installation, inPlaceLoader());
    else upgradeNativeArchive(transaction, installation, inPlaceLoader(), assertStopped);
    const current = readInPlaceInstallation();
    if (current?.phase !== "prepared" || current.transactionId !== installation.transactionId)
        throw rpmActionIssue("transaction");
    return current;
}

function needsLoaderUpgrade(
    transaction: ArchiveTransaction,
    installation: PreparedInstallation,
): boolean {
    if (archivePosition(transaction, installation) !== "patched") throw rpmActionIssue("previous");
    return Boolean(
        installation.nextPatched ||
            hasRetiredRenderer(transaction.archive) ||
            needsControlUpgrade() ||
            needsRuntimeUpgrade(inPlaceReleaseStore()),
    );
}

function installedRelease(
    transaction: ArchiveTransaction,
    installation: PreparedInstallation,
    candidate: string,
) {
    const upgraded = needsLoaderUpgrade(transaction, installation);
    const version = upgraded
        ? upgradeRuntime(transaction, installation, candidate)
        : activeRelease(inPlaceReleaseStore())?.version;
    if (!version) throw rpmActionIssue("inactive");
    configureWatcher(true);
    refreshWatchers(true);
    return { action: upgraded ? ("installed" as const) : ("unchanged" as const), version };
}

function recoverInstallFailure(
    transaction: ArchiveTransaction,
    installation: InPlaceInstallation,
    error: unknown,
): never {
    try {
        if (installation.phase === "preparing") resetPreparation(installation);
        else restoreArchive(transaction, installation, assertStopped);
        cleanInstallation(installation);
    } catch (recovery) {
        throw new AggregateError(
            [error, recovery],
            rpmActionText("recovery", { error: String(error), recovery: String(recovery) }),
        );
    }
    throw error;
}

export function installInPlace(packageRoot: string): {
    action: "installed" | "unchanged";
    version: string;
} {
    return withRpmLock(() => {
        const manifest = verifyRelease(packageRoot, "in-place");
        const prior = readInPlaceInstallation();
        let installation = prior ?? prepareInstaller();
        const transaction = inPlaceTransaction(installation);
        if (installation.phase === "removing") throw rpmActionIssue("removing");
        if (installation.phase === "installed")
            return installedRelease(transaction, installation, packageRoot);
        if (installation.phase === "prepared")
            installation = resumePreparation(transaction, installation);
        try {
            if (installation.phase === "preparing") {
                if (prior) resetPreparation(installation);
                const proofs = prepareArchive(
                    transaction,
                    installation.entry,
                    installation.original,
                    inPlaceLoader(),
                );
                installation = { ...installation, phase: "prepared", ...proofs };
                writeInstallationReceipt(transaction.receipt, installation);
            }
            installControl(packageRoot);
            selectRelease(packageRoot, inPlaceReleaseStore());
            configureWatcher(true);
            commitArchive(transaction, installation, assertStopped);
            writeInstallationReceipt(transaction.receipt, { ...installation, phase: "installed" });
            refreshWatchers(true);
            return { action: "installed", version: manifest.version };
        } catch (error) {
            return recoverInstallFailure(transaction, installation, error);
        }
    });
}

function removeUnregisteredReceiptStages() {
    const remnants = unregisteredReceiptStages();
    if (!fs.existsSync(IN_PLACE_ROOT)) return;
    for (const file of remnants) fs.unlinkSync(file);
    fs.rmdirSync(IN_PLACE_ROOT);
    syncPath(path.dirname(IN_PLACE_ROOT));
}

function removePreparedInstallation(installation: PreparedInstallation) {
    const transaction = inPlaceTransaction(installation);
    const position = archivePosition(transaction, installation);
    if (position === "patched") {
        assertOriginalRpmRecorded(transaction.archive, installation.package, installation.original);
        assertCompatibleExecutables(path.join(IN_PLACE_APP, "ChatGPT"), installation.version);
    } else if (inspectStockArchive().kind !== "stock") {
        throw rpmActionIssue("owner");
    }
    writeInstallationReceipt(transaction.receipt, { ...installation, phase: "removing" });
    if (position === "patched") restoreArchive(transaction, installation, assertStopped);
    cleanInstallation(installation);
    return position === "patched" ? "restored" : "kept-rpm";
}

export function uninstallInPlace(): { action: "restored" | "kept-rpm" | "not-installed" } {
    return withRpmLock(() => {
        const installation = readInPlaceInstallation();
        if (!installation) {
            removeUnregisteredReceiptStages();
            return { action: "not-installed" };
        }
        if (installation.phase === "preparing") {
            resetPreparation(installation);
            cleanInstallation(installation);
            return { action: "restored" };
        }
        return { action: removePreparedInstallation(installation) };
    });
}

export function adjustInPlaceRelease(candidate?: string): string {
    return withRpmLock(
        () => {
            const installation = readInPlaceInstallation();
            if (installation?.phase !== "installed") throw rpmActionIssue("unverified");
            const transaction = inPlaceTransaction(installation);
            if (archivePosition(transaction, installation) !== "patched")
                throw rpmActionIssue("unverified");
            if (candidate) return upgradeRuntime(transaction, installation, candidate);
            if (needsLoaderUpgrade(transaction, installation)) throw rpmActionIssue("rollback");
            return selectRelease(null, inPlaceReleaseStore()).version;
        },
        { requiresStopped: false },
    );
}

function patchedStatus(installation: InPlaceInstallation): InPlaceWatchStatus {
    const version = readInPlaceBuildVersion();
    try {
        if (version !== installation.version)
            throw rpmActionIssue("mismatch", { version: installation.version });
        assertCompatibleExecutables(path.join(IN_PLACE_APP, "ChatGPT"), version);
        readRuntimeFile();
        return { kind: "ready" };
    } catch (error) {
        return incompatibleBuild(version, error);
    }
}

function upgradeRequired(installation: InPlaceInstallation): InPlaceWatchStatus {
    return {
        kind: "upgrade-required",
        fingerprint: sha256(`${installation.transactionId}/${installation.phase}`),
        message: rpmActionText("upgrade"),
    };
}

export function inPlaceStatus(): InPlaceWatchStatus {
    try {
        const installation = readInPlaceInstallation();
        if (!installation) {
            if (unregisteredReceiptStages().length) throw rpmActionIssue("interrupted");
            return { kind: "not-installed" };
        }
        const archive = inPlaceTransaction(installation);
        if (installation.phase === "preparing" || installation.phase === "prepared")
            return upgradeRequired(installation);
        if (installation.phase !== "installed")
            throw rpmActionIssue("phase", { phase: installation.phase });
        if (archivePosition(archive, installation) === "patched") {
            if (needsLoaderUpgrade(archive, installation)) return upgradeRequired(installation);
            return patchedStatus(installation);
        }
        const observed = inspectStockArchive();
        if (observed.kind === "stock") {
            return {
                kind: "loader-replaced",
                fingerprint: `${observed.package}/${observed.entry}/${observed.sha256}`,
                message: rpmActionText("replaced", { version: observed.version }),
            };
        }
        if (observed.kind === "unknown") throw observed.error;
        throw rpmActionIssue("missing");
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return {
            kind: "unverifiable",
            fingerprint: sha256(watchCause(error)),
            message: rpmActionText("check", { detail }),
        };
    }
}

export function purgeInPlaceData(): boolean {
    if (process.getuid?.() === 0) throw rpmActionIssue("user");
    if (inPlaceStatus().kind !== "not-installed") throw rpmActionIssue("uninstall");
    const directory = inPlaceUserDirectory();
    const info = fs.lstatSync(directory, { throwIfNoEntry: false });
    if (!info) return false;
    if (!info.isDirectory() || info.uid !== process.getuid?.()) throw rpmActionIssue("data");
    assertRemovalSafe(directory);
    fs.rmSync(directory, { recursive: true });
    return true;
}

export function runInPlaceCheck() {
    return checkInPlaceUpgrade(
        inPlaceUserDirectory(),
        () => withRpmLock(inPlaceStatus, { shared: true }),
        ({ message }) => notifyInPlace(message),
    );
}
