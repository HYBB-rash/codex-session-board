import { randomUUID } from "node:crypto";
import {
    copyFileSync,
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmdirSync,
    rmSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import * as path from "node:path";
import { sha256File } from "../asar.js";
import { inPlaceReleaseStore } from "../in-place/receipt.js";
import { assertSystemPath } from "../in-place/target.js";
import * as paths from "../paths.js";
import { publishFile, setSystemReleasePermissions } from "../system-files.js";
import {
    isReleaseId,
    type ReleaseManifest,
    readReleaseManifest,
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
    return paths.inPlaceRuntime ? inPlaceReleaseStore() : path.join(paths.stateDir, "releases");
}

export function releasePointer(store: string): ReleasePointer | null {
    const file = path.join(store, "active.json");
    if (!existsSync(file)) return null;
    const value: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof value !== "object" || value === null) throw new Error("invalid release activation");
    const entry = value as Partial<ReleasePointer>;
    if (!isReleaseId(entry.current) || (entry.previous !== null && !isReleaseId(entry.previous))) {
        throw new Error("invalid release activation");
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

export function verifyStoreRelease(
    store: string,
    release: string,
    id?: string,
    mismatch?: string,
): ReleaseManifest {
    const target = store === inPlaceReleaseStore() ? "in-place" : undefined;
    return verifyRelease(release, target, id, mismatch);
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
    verifyRelease(stage, platform, id, "release manifest changed while staging");
    if (system) setSystemReleasePermissions(stage, kind === "control");
    renameSync(stage, target);
}

function stageRelease(packageRoot: string, store: string, id: string): void {
    const destination = path.join(store, id);
    const system = store === inPlaceReleaseStore();
    if (existsSync(destination)) {
        if (system) assertSystemPath(releaseManifestPath(destination), false);
        verifyStoreRelease(store, destination, id);
        return;
    }
    const temporary = path.join(store, `stage-${randomUUID()}`);
    try {
        publishRelease(packageRoot, temporary, destination, system ? "system" : "private", id);
    } finally {
        rmSync(temporary, { recursive: true, force: true });
    }
}

function allowErrno<Result>(action: () => Result, ...codes: string[]): { value: Result } | null {
    try {
        return { value: action() };
    } catch (error) {
        if (!codes.includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        return null;
    }
}

function removeLock(lock: string, owner: string): void {
    if (allowErrno(() => unlinkSync(path.join(lock, owner)), "ENOENT"))
        allowErrno(() => rmdirSync(lock), "ENOENT", "ENOTEMPTY");
}

function clearExitedOwner(lock: string, operation: string): void {
    const names = allowErrno(() => readdirSync(lock), "ENOENT")?.value;
    const owner = names?.[0];
    if (!owner) return;
    const pid = /^(\d+)-[a-f0-9-]+$/.exec(owner)?.[1];
    if (!pid || names?.length !== 1) throw new Error(`unknown transaction lock at ${lock}`);
    if (allowErrno(() => process.kill(Number(pid), 0), "ESRCH"))
        throw new Error(`another ${operation} is in progress (pid ${pid})`);
    removeLock(lock, owner);
}

function acquireLock(lock: string, owner: string, operation: string): void {
    const candidate = mkdtempSync(path.join(path.dirname(lock), ".lock-"));
    try {
        writeFileSync(path.join(candidate, owner), "");
        if (!allowErrno(() => renameSync(candidate, lock), "ENOTEMPTY", "EEXIST")) {
            clearExitedOwner(lock, operation);
            renameSync(candidate, lock);
        }
    } finally {
        rmSync(candidate, { recursive: true, force: true });
    }
}

export function withDirectoryLock<Result>(
    lock: string,
    change: () => Result,
    operation = "transaction",
): Result {
    const owner = `${process.pid}-${randomUUID()}`;
    acquireLock(lock, owner, operation);
    try {
        return change();
    } finally {
        removeLock(lock, owner);
    }
}

function changeRelease<Result>(store: string, change: () => Result): Result {
    mkdirSync(store, { recursive: true, mode: store === inPlaceReleaseStore() ? 0o755 : 0o700 });
    return withDirectoryLock(path.join(store, ".activating"), change, "update or rollback");
}

export function activateRelease(packageRoot: string, store = releaseStore()): ReleaseManifest {
    return changeRelease(store, () => {
        const manifest = verifyStoreRelease(store, packageRoot);
        const id = sha256File(releaseManifestPath(packageRoot));
        stageRelease(packageRoot, store, id);
        const previous = releasePointer(store)?.current ?? null;
        if (previous !== id) writePointer(store, { current: id, previous });
        return manifest;
    });
}

function storedRelease(store: string, id: string): ReleaseManifest {
    return verifyStoreRelease(store, path.join(store, id), id);
}

export function rollbackRelease(store = releaseStore()): ReleaseManifest {
    return changeRelease(store, () => {
        const pointer = releasePointer(store);
        if (!pointer?.previous) throw new Error("no earlier board release is installed");
        const manifest = storedRelease(store, pointer.previous);
        writePointer(store, { current: pointer.previous, previous: pointer.current });
        return manifest;
    });
}

export function activeRelease(store = releaseStore()): ReleaseManifest | null {
    const pointer = releasePointer(store);
    return pointer && storedRelease(store, pointer.current);
}

const runtimeManifest = releaseManifestPath(path.dirname(paths.outputDir));

export function runningVersion(manifest = runtimeManifest): string {
    return existsSync(manifest) ? readReleaseManifest(manifest).version : "dev";
}

function updateStatus(start: boolean): UpdateStatus {
    const running = runningVersion();
    const status = { available: false, runningVersion: running };
    if (paths.inPlaceRuntime) {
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
    const packageRoot = path.join(paths.stateDir, "update-candidate");
    const manifest = releaseManifestPath(packageRoot);
    if (!existsSync(manifest)) return status;
    const candidate = readReleaseManifest(manifest);
    if (candidate.platform !== releasePlatform())
        throw new Error(`update candidate is for ${candidate.platform}`);
    if (start) activateRelease(packageRoot);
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
