import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
    copyFileSync,
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmdirSync,
    rmSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import * as path from "node:path";
import { releaseIssue, releaseText } from "../../i18n/command/release.js";
import { isSha256, sha256File } from "../file-hash.js";
import { assertSystemPath } from "../in-place/target.js";
import {
    bundledDesktop,
    inPlaceReleaseStore,
    inPlaceRuntime,
    outputDir,
    stateDir,
} from "../paths.js";
import { assertRemovalSafe } from "../protected-data.js";
import {
    allowErrno,
    publishFile,
    setSystemReleasePermissions,
    syncPath,
    withTemporaryDirectorySync,
} from "../system-files.js";
import {
    filesMatch,
    needsSessionUpgrade,
    type ReleaseManifest,
    readReleaseManifest,
    releaseFiles,
    releaseManifestPath,
    releasePlatform,
    verifyRelease,
} from "./manifest.js";

interface ReleasePointer {
    current: string;
    previous: string | null;
}

export interface UpdateStatus {
    available: boolean;
    phase?: "up_to_date" | "active" | "awaiting_desktop_reload" | "failed";
    version?: string;
    runningVersion?: string;
    error?: string;
    failedStage?: "verifying" | "installing";
}

export function releaseStore(): string {
    return inPlaceRuntime ? inPlaceReleaseStore() : path.join(stateDir, "releases");
}

export function releasePointer(store: string): ReleasePointer | null {
    const file = path.join(store, "active.json");
    if (!existsSync(file)) return null;
    const value: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof value !== "object" || value === null) throw releaseIssue("activation");
    const entry = value as Partial<ReleasePointer>;
    if (!isSha256(entry.current) || (entry.previous !== null && !isSha256(entry.previous))) {
        throw releaseIssue("activation");
    }
    return entry as ReleasePointer;
}

function writePointer(store: string, pointer: ReleasePointer): void {
    const temporary = path.join(store, `active-${randomUUID()}.tmp`);
    const file = path.join(store, "active.json");
    try {
        const mode = store === inPlaceReleaseStore() ? 0o644 : 0o600;
        publishFile(temporary, file, `${JSON.stringify(pointer)}\n`, mode, "w");
    } finally {
        rmSync(temporary, { force: true });
    }
}

function verifyStoreRelease(store: string, release: string, id?: string): ReleaseManifest {
    const target = store === inPlaceReleaseStore() ? "in-place" : undefined;
    return verifyRelease(release, target, id);
}

export function publishRelease(
    source: string,
    stage: string,
    target: string,
    kind: "private" | "system" | "control",
    id?: string,
): void {
    const system = kind !== "private";
    mkdirSync(stage, { mode: system ? 0o755 : 0o700 });
    cpSync(path.join(source, "dist"), path.join(stage, "dist"), { recursive: true });
    const copyManifest = kind === "control" ? copyFileSync : cpSync;
    copyManifest(releaseManifestPath(source), releaseManifestPath(stage));
    const platform = system ? "in-place" : undefined;
    verifyRelease(stage, platform, id, releaseText("staged"));
    if (system) setSystemReleasePermissions(stage, kind === "control");
    renameSync(stage, target);
}

function stageRelease(packageRoot: string, store: string) {
    const manifest = verifyStoreRelease(store, packageRoot);
    const id = sha256File(releaseManifestPath(packageRoot));
    const destination = path.join(store, id);
    const system = store === inPlaceReleaseStore();
    if (existsSync(destination)) {
        if (system) assertSystemPath(releaseManifestPath(destination), false);
        verifyStoreRelease(store, destination, id);
    } else {
        const temporary = path.join(store, `stage-${randomUUID()}`);
        try {
            publishRelease(packageRoot, temporary, destination, system ? "system" : "private", id);
        } finally {
            rmSync(temporary, { recursive: true, force: true });
        }
    }
    return { manifest, id };
}

function removeLock(lock: string, owner: string): void {
    if (allowErrno(() => unlinkSync(path.join(lock, owner)), "ENOENT"))
        allowErrno(() => rmdirSync(lock), "ENOENT", "ENOTEMPTY");
}

type LockOperation = "transaction" | "copy" | "switchRelease";

function clearExitedOwner(lock: string, operation: LockOperation): void {
    const names = allowErrno(() => readdirSync(lock), "ENOENT")?.value;
    const owner = names?.[0];
    if (!owner) return;
    const pid = /^(\d+)-[a-f0-9-]+$/.exec(owner)?.[1];
    if (!pid || names?.length !== 1) throw releaseIssue("lock", { path: lock });
    if (allowErrno(() => process.kill(Number(pid), 0), "ESRCH"))
        throw releaseIssue(operation, { pid });
    removeLock(lock, owner);
}

function acquireLock(lock: string, owner: string, operation: LockOperation): void {
    withTemporaryDirectorySync(path.join(path.dirname(lock), ".lock-"), (candidate) => {
        writeFileSync(path.join(candidate, owner), "");
        if (!allowErrno(() => renameSync(candidate, lock), "ENOTEMPTY", "EEXIST")) {
            clearExitedOwner(lock, operation);
            renameSync(candidate, lock);
        }
    });
}

export function withDirectoryLock<Result>(
    lock: string,
    change: () => Result,
    operation: LockOperation = "transaction",
): Result {
    const owner = `${process.pid}-${randomUUID()}`;
    acquireLock(lock, owner, operation);
    try {
        return change();
    } finally {
        removeLock(lock, owner);
    }
}

function storedRelease(store: string, id: string): ReleaseManifest {
    return verifyStoreRelease(store, path.join(store, id), id);
}

function pendingCopy(store: string, deployment: string) {
    return path.join(store, `copy-${sha256File(releaseManifestPath(deployment))}.json`);
}

function finishCopyExchange(store: string, deployment: string) {
    const pending = pendingCopy(store, deployment);
    const info = lstatSync(pending, { throwIfNoEntry: false });
    if (!info) return;
    const active = activeRelease(store);
    if (
        !info.isFile() ||
        info.nlink !== 1 ||
        !active ||
        sha256File(pending) !== releasePointer(store)?.current
    )
        throw releaseIssue("interrupted");
    if (filesMatch(active.files, releaseFiles(path.join(deployment, "dist")))) {
        renameSync(pending, releaseManifestPath(deployment));
        syncPath(deployment);
    } else {
        needsSessionUpgrade(deployment, releasePlatform());
        unlinkSync(pending);
    }
    syncPath(store);
}

function withCopyInstaller<Result>(deployment: string, run: (store: string) => Result) {
    const store = path.join(deployment, "state/releases");
    if (!existsSync(store)) needsSessionUpgrade(deployment, releasePlatform());
    mkdirSync(store, { recursive: true, mode: 0o700 });
    return withDirectoryLock(
        path.join(store, ".activating"),
        () => {
            finishCopyExchange(store, deployment);
            needsSessionUpgrade(deployment, releasePlatform());
            assertRemovalSafe(path.join(deployment, "dist"));
            return run(store);
        },
        "copy",
    );
}

export function stageCopyInstaller(candidate: string, deployment: string) {
    return withCopyInstaller(deployment, (store) =>
        path.join(store, stageRelease(candidate, store).id),
    );
}

export function replaceCopyInstaller(deployment: string) {
    withCopyInstaller(deployment, (store) => {
        const id = releasePointer(store)?.current;
        if (!id) throw releaseIssue("noActive");
        const active = path.join(store, id);
        verifyRelease(active, releasePlatform(), id);
        if (id === sha256File(releaseManifestPath(deployment))) return;
        withTemporaryDirectorySync(path.join(store, ".copy-"), (candidate) => {
            cpSync(path.join(active, "dist"), path.join(candidate, "dist"), { recursive: true });
            copyFileSync(releaseManifestPath(active), releaseManifestPath(candidate));
            verifyRelease(candidate, releasePlatform(), id);
            syncPath(releaseManifestPath(candidate));
            const pending = pendingCopy(store, deployment);
            renameSync(releaseManifestPath(candidate), pending);
            syncPath(store);
            execFileSync("/usr/bin/mv", [
                "--exchange",
                "--no-copy",
                "-T",
                "--",
                path.join(candidate, "dist"),
                path.join(deployment, "dist"),
            ]);
            syncPath(deployment);
            finishCopyExchange(store, deployment);
            verifyRelease(deployment, releasePlatform(), id);
        });
    });
}

export function selectRelease(candidate: string | null, store = releaseStore()): ReleaseManifest {
    const change = () => {
        const staged = candidate === null ? null : stageRelease(candidate, store);
        const pointer = releasePointer(store);
        const current = staged?.id ?? pointer?.previous;
        if (!current) throw releaseIssue("noPrevious");
        const manifest = staged?.manifest ?? storedRelease(store, current);
        const previous = pointer?.current ?? null;
        if (!staged || previous !== current) writePointer(store, { current, previous });
        return manifest;
    };
    mkdirSync(store, { recursive: true, mode: store === inPlaceReleaseStore() ? 0o755 : 0o700 });
    return withDirectoryLock(path.join(store, ".activating"), change, "switchRelease");
}

export function needsRuntimeUpgrade(store = releaseStore()) {
    const pointer = releasePointer(store);
    if (!pointer) return false;
    const target = store === inPlaceReleaseStore() ? "in-place" : releasePlatform();
    return needsSessionUpgrade(path.join(store, pointer.current), target, pointer.current);
}

export function activeRelease(store = releaseStore()): ReleaseManifest | null {
    const pointer = releasePointer(store);
    return pointer && storedRelease(store, pointer.current);
}

const runtimeManifest = releaseManifestPath(path.dirname(outputDir));

export function runningVersion(manifest = runtimeManifest): string {
    return existsSync(manifest) ? readReleaseManifest(manifest).version : "dev";
}

function updateStatus(start: boolean): UpdateStatus {
    const running = runningVersion();
    const status = { available: false, runningVersion: running };
    if (bundledDesktop) return status;
    if (inPlaceRuntime) {
        const installed = activeRelease();
        if (!installed || sha256File(runtimeManifest) === releasePointer(releaseStore())?.current)
            return status;
        return {
            available: true,
            phase: "awaiting_desktop_reload",
            runningVersion: running,
            version: installed.version,
        };
    }
    const packageRoot = path.join(stateDir, "update-candidate");
    const manifest = releaseManifestPath(packageRoot);
    if (!existsSync(manifest)) return status;
    const candidate = readReleaseManifest(manifest);
    if (candidate.platform !== releasePlatform())
        throw releaseIssue("candidate", { platform: candidate.platform });
    if (start) selectRelease(packageRoot);
    const active = releasePointer(releaseStore())?.current;
    const target = sha256File(manifest);
    const result = { available: true, version: candidate.version, runningVersion: running };
    if (active !== target) return result;
    const loaded = existsSync(runtimeManifest) && sha256File(runtimeManifest) === active;
    return { ...result, phase: loaded ? "active" : "awaiting_desktop_reload" };
}

export function boardUpdateStatus(start = false): UpdateStatus {
    try {
        return updateStatus(start);
    } catch (error) {
        return {
            available: true,
            phase: "failed",
            failedStage: start ? "installing" : "verifying",
            error: error instanceof Error ? error.message : String(error),
        };
    }
}
