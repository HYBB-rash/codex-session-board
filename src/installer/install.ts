import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { isRecord } from "../object.js";
import { readEntry, sha256File, withArchive } from "./asar.js";
import { LINK_NAME, loaderStub, PATCH_VERSION, SENTINEL } from "./constants.js";
import {
    assertIsolatedPath,
    assertMacMetadataAvailable,
    assertTestCopyStopped,
    backupMacMetadata,
    copyFile,
    ensureTestCopy,
    hasIsolatedMacBundleIdentifier,
    linkFile,
    restoreMacMetadata,
    setIsolatedMacBundleIdentifier,
    signPatchedCopy,
} from "./copy.js";
import { type Detection, detect, findSystemApp, locateApp } from "./detect.js";
import {
    dittoBundle,
    hasBundle,
    macCandidate,
    macPending,
    macWorkspace,
    officialBackup,
    publishMacCopy,
    recoverMacCopy,
    verifyBundleState,
    withMacCopyLock,
} from "./mac/copy.js";
import {
    embeddedFramework,
    updateEmbeddedIntegrity,
    verifyEmbeddedIntegrity,
} from "./mac/integrity.js";
import { signEmbeddedCopy, verifyOfficialCopy } from "./mac/signing.js";
import { requireCompatibleBuild } from "./official-rpm.js";
import * as paths from "./paths.js";
import {
    needsRuntimeUpgrade,
    releasePointer,
    releaseStore,
    selectRelease,
} from "./release/store.js";
import { hasStartupLoader, patchStartupArchive, requiresLoaderUpgrade } from "./startup-archive.js";
import { publishFile } from "./system-files.js";

export type InstallState = ReturnType<typeof parseState>;

export interface InstallResult {
    action: "unchanged" | "patched";
    state: InstallState;
    source: Detection;
    copy: Detection;
}

function expectFields(value: unknown, label = ""): Record<string, unknown> {
    if (!isRecord(value))
        throw new Error(`install state${label ? ` ${label}` : ""} is not an object`);
    return value;
}

function expectString(value: unknown, label: string): string {
    if (typeof value !== "string") throw new Error(`install state ${label} is not a string`);
    return value;
}

function optionalString(value: unknown, label: string): string | undefined {
    return value === undefined ? undefined : expectString(value, label);
}

const nullableFields = ["rpm", "runtimeType"] as const;
const versions = ["codexVersion", "runtimeType", "chromiumVersion"] as const;
const sourceFields = ["path", ...versions, "rpm"] as const;
const appFields = [...versions, "archive", "entry"] as const;

function stringFields<Field extends string>(value: unknown, label: string, ...names: Field[]) {
    const fields = expectFields(value, label);
    return Object.fromEntries(
        names.map((name) => [
            name,
            fields[name] === null && nullableFields.some((field) => field === name)
                ? null
                : expectString(fields[name], `${label}.${name}`),
        ]),
    ) as { [Name in Field]: Name extends (typeof nullableFields)[number] ? string | null : string };
}

function readMac(value: unknown) {
    if (value === undefined) return;
    const receipt = expectFields(value, "mac") as { bootedAt?: unknown };
    const hashes = stringFields(receipt, "mac", "originalCodeHash", "patchedCodeHash");
    const bootedAt = optionalString(receipt.bootedAt, "mac.bootedAt");
    return { ...hashes, ...(bootedAt === undefined ? {} : { bootedAt }) };
}

function parseState(value: unknown) {
    const receipt = expectFields(value);
    const { schema, status, removedAt: rawRemovedAt } = receipt;
    if (schema !== 1) throw new Error("install state schema is not 1");
    if (status !== "installed" && status !== "removed")
        throw new Error("install state status is not installed or removed");
    const removedAt = optionalString(rawRemovedAt, "removedAt");
    const { target, files, backup, loader, source, app, mac, patchVersion, installedAt } = receipt;
    const { kind, path: targetPath } = expectFields(target, "target");
    if (kind !== "test-copy") throw new Error("install state target.kind is not test-copy");
    const { archive } = expectFields(files, "files");
    const backupFields = expectFields(backup, "backup");
    const loaderFields = expectFields(loader, "loader");
    const archiveFields = ["path", "originalSha256", "patchedSha256"] as const;
    const state = {
        schema,
        status,
        patchVersion: expectString(patchVersion, "patchVersion"),
        installedAt: expectString(installedAt, "installedAt"),
        source: stringFields(source, "source", ...sourceFields),
        target: { kind, path: expectString(targetPath, "target.path") },
        app: stringFields(app, "app", ...appFields),
        files: { archive: stringFields(archive, "files.archive", ...archiveFields) },
        backup: stringFields(backupFields, "backup", "archive"),
        loader: stringFields(loaderFields, "loader", "sentinel", "link", "runtime"),
    };
    const macReceipt = readMac(mac);
    return {
        ...state,
        ...(removedAt === undefined ? {} : { removedAt }),
        ...(macReceipt === undefined ? {} : { mac: macReceipt }),
    };
}

function readStateFile(file: string): InstallState | null {
    if (!fs.existsSync(file)) return null;
    const state = parseState(JSON.parse(fs.readFileSync(file, "utf8")));
    if (state.target.path !== paths.testApp)
        throw new Error("install state belongs to a different Enhancer copy");
    return state;
}

export function withRecoveredMacCopy<Result>(
    operation: (previous: InstallState | null) => Result,
): Result {
    const source = macSource();
    return withMacCopyLock(source, () => {
        finishMacCopy(source);
        return operation(readStateFile(paths.installState));
    });
}

function macSource(): string {
    const receipt = readStateFile(paths.installState) ?? readStateFile(macPending);
    return receipt?.source.path ?? findSystemApp().appDir;
}

function finishMacCopy(source = macSource()): void {
    recoverMacCopy(source, () => readStateFile(macPending), writeState);
}

export function readState(): InstallState | null {
    if (process.platform === "darwin" && fs.existsSync(macPending)) {
        return withRecoveredMacCopy((state) => state);
    }
    return readStateFile(paths.installState);
}

export function writeState(state: InstallState): void {
    fs.mkdirSync(paths.stateDir, { recursive: true });
    writeAtomic(paths.installState, `${JSON.stringify(state, null, 2)}\n`, 0o600);
}

function writeAtomic(file: string, value: string | Buffer, mode: number): void {
    const next = `${file}.${randomUUID()}.next`;
    try {
        publishFile(next, file, value, mode);
    } catch (error) {
        recover(error, [() => fs.rmSync(next, { force: true })]);
    }
}

function backupBaseline(archivePath: string, version: string, currentHash: string): string {
    if (version !== path.basename(version) || version === "." || version === "..") {
        throw new Error("invalid baseline version");
    }
    const directory = path.join(paths.backupDir, version);
    fs.mkdirSync(directory, { recursive: true });
    const stable = path.join(directory, "app.asar");
    const present = fs.existsSync(stable);
    if (present && sha256File(stable) === currentHash) return stable;
    const backup = present ? path.join(directory, `${currentHash}.asar`) : stable;
    if (!present || !fs.existsSync(backup)) copyFile(archivePath, backup);
    return backup;
}

function writeLink(file: string): void {
    const link = {
        home: paths.root,
        runtime: paths.runtimeMain,
        patchVersion: PATCH_VERSION,
    };
    writeAtomic(file, `${JSON.stringify(link, null, 2)}\n`, 0o600);
}

function readLink(file: string): { bytes: Buffer; mode: number } | null {
    const status = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!status) return null;
    if (!status.isFile()) throw new Error(`Enhancer loader link is not a file: ${file}`);
    return { bytes: fs.readFileSync(file), mode: status.mode & 0o777 };
}

function recover(error: unknown, steps: ReadonlyArray<() => void>): never {
    const failures: unknown[] = [];
    for (const step of steps) {
        try {
            step();
        } catch (failure) {
            failures.push(failure);
        }
    }
    if (failures.length > 0) {
        throw new AggregateError(
            [error, ...failures],
            `${String(error)}; recovery failed: ${failures.map(String).join("; ")}`,
            { cause: error },
        );
    }
    throw error;
}

function prepareCopy(source: Detection): Detection {
    ensureTestCopy(source);
    const copy = detect(paths.testApp);
    assertIsolatedPath(copy.archive.archivePath, source.appDir);
    return copy;
}

export function assertBackupDigest(state: InstallState): void {
    if (
        !fs.lstatSync(state.backup.archive).isFile() ||
        sha256File(state.backup.archive) !== state.files.archive.originalSha256
    )
        throw new Error("stored archive backup no longer matches its checksum");
}

function previousPatch(currentHash: string): InstallState | null {
    const state = readState();
    if (state?.status !== "installed") return null;
    if (state.files.archive.patchedSha256 !== currentHash)
        throw new Error("the copy archive changed after installation");
    assertMacMetadataAvailable(state.backup.archive);
    assertBackupDigest(state);
    return state;
}

function verifyPatch(
    backupPath: string,
    archivePath: string,
    entry: string,
    expectedStartup: Buffer,
): void {
    withArchive(backupPath, (backup) =>
        withArchive(archivePath, (patched) => {
            if (!readEntry(patched, entry).equals(expectedStartup))
                throw new Error("patched startup entry differs from the expected program");
            const manifest = readEntry(backup, "package.json");
            if (!readEntry(patched, "package.json").equals(manifest))
                throw new Error("patched archive changed package.json");
        }),
    );
}

function assertUnpatched(copy: Detection): void {
    if (hasStartupLoader(copy.archive.archivePath, copy.archive.main)) {
        throw new Error(
            "startup entry already contains the loader but the archive is not the recorded patch; uninstall first",
        );
    }
}

function backupCopy(copy: Detection, currentHash: string): string {
    const { archivePath } = copy.archive;
    const backupPath = backupBaseline(archivePath, copy.codexVersion, currentHash);
    if (sha256File(backupPath) !== currentHash) {
        throw new Error("backup does not match the archive that will be patched");
    }
    backupMacMetadata(copy, backupPath);
    return backupPath;
}

function patchStartupEntry(copy: Detection, backupPath: string, originalSha256: string): void {
    const { archivePath, main: entry } = copy.archive;
    const stub = Buffer.from(loaderStub());
    const startup = patchStartupArchive(archivePath, entry, stub, originalSha256);
    verifyPatch(backupPath, archivePath, entry, startup);
}

function buildState(
    source: Detection,
    copy: Detection,
    originalSha256: string,
    backupPath: string,
): InstallState {
    const { relativeArchive, main, archivePath } = copy.archive;
    return {
        schema: 1,
        status: "installed",
        patchVersion: PATCH_VERSION,
        installedAt: new Date().toISOString(),
        source: stringFields({ ...source, path: source.appDir }, "source", ...sourceFields),
        target: { kind: "test-copy", path: paths.testApp },
        app: stringFields({ ...copy, archive: relativeArchive, entry: main }, "app", ...appFields),
        files: {
            archive: {
                path: path.join(relativeArchive),
                originalSha256,
                patchedSha256: sha256File(archivePath),
            },
        },
        backup: { archive: backupPath },
        loader: { sentinel: SENTINEL, link: LINK_NAME, runtime: paths.runtimeMain },
    };
}

function activateInitialRelease(): void {
    const existing = releasePointer(releaseStore());
    if (existing && !needsRuntimeUpgrade()) return;
    const candidate = path.dirname(paths.outputDir);
    const manifest = path.join(candidate, "release.json");
    if (fs.existsSync(manifest)) selectRelease(candidate);
    else if (existing) throw new Error("upgrade this copy with a verified session-only package");
}

function verifyCopyUpgrade(state: InstallState, source: Detection, copy: Detection) {
    if (
        state.app.entry !== copy.archive.main ||
        state.app.codexVersion !== copy.codexVersion ||
        state.files.archive.path !== copy.archive.relativeArchive ||
        !hasStartupLoader(copy.archive.archivePath, copy.archive.main)
    )
        throw new Error("the copy no longer matches the recorded build");
    const hash = state.files.archive.originalSha256;
    if (copy.platform === "darwin") {
        verifyOfficialCopy(source.appDir, source.archive.archivePath);
        if (
            source.codexVersion !== copy.codexVersion ||
            sha256File(source.archive.archivePath) !== hash
        )
            throw new Error("the macOS source differs from the original signed build");
    }
}

function verifyLinuxBuild(copy: Detection, hash: string) {
    const build = requireCompatibleBuild(copy.codexVersion);
    const renderer = path.join(path.dirname(copy.archive.archivePath), "webview.asar");
    if (
        build.archiveSha256 !== hash ||
        sha256File(renderer) !== build.rendererSha256 ||
        sha256File(copy.binary) !== build.binarySha256 ||
        sha256File(path.join(copy.appDir, "resources/codex")) !== build.backendSha256 ||
        sha256File(locateApp(copy.appDir).startScript) !== build.launcherSha256
    )
        throw new Error("the copy does not match the verified RPM build");
}

function installLegacy(source: Detection): InstallResult {
    const copy = prepareCopy(source);
    const archivePath = copy.archive.archivePath;
    const currentHash = sha256File(archivePath);
    const previous = previousPatch(currentHash);
    const originalSha256 = previous?.files.archive.originalSha256 ?? currentHash;
    if (copy.platform === "linux") verifyLinuxBuild(copy, originalSha256);
    if (
        previous &&
        !requiresLoaderUpgrade(archivePath, previous.patchVersion) &&
        (copy.platform !== "darwin" || hasIsolatedMacBundleIdentifier(copy.appDir))
    ) {
        activateInitialRelease();
        return { action: "unchanged", state: previous, source, copy };
    }
    if (previous) verifyCopyUpgrade(previous, source, copy);
    else assertUnpatched(copy);
    activateInitialRelease();
    const file = linkFile(locateApp(copy.appDir).resourcesDir);
    assertIsolatedPath(file, source.appDir);
    const previousLink = readLink(file);
    const rollbackArchive = backupCopy(copy, currentHash);
    const backupPath = previous?.backup.archive ?? rollbackArchive;
    try {
        if (previous) {
            copyFile(backupPath, archivePath);
            if (copy.platform === "darwin") fs.rmSync(file, { force: true });
            restoreMacMetadata(copy.appDir, backupPath);
            assertUnpatched(copy);
        }
        patchStartupEntry(copy, backupPath, originalSha256);
        writeLink(file);
        signPatchedCopy(copy);
        const state = buildState(source, copy, originalSha256, backupPath);
        writeState(state);
        return { action: "patched", state, source, copy };
    } catch (error) {
        recover(error, [
            () => copyFile(rollbackArchive, archivePath),
            () => {
                if (previousLink) writeAtomic(file, previousLink.bytes, previousLink.mode);
                else fs.rmSync(file, { force: true });
            },
            () => restoreMacMetadata(copy.appDir, rollbackArchive),
        ]);
    }
}

function backUpOfficialBundle(source: Detection, destination: string, codeHash: string): void {
    if (!hasBundle(paths.backupDir)) fs.mkdirSync(paths.backupDir, { mode: 0o700 });
    const reused = hasBundle(destination);
    const candidate = reused ? destination : path.join(macWorkspace, "stock.app");
    if (!reused) dittoBundle(source.appDir, candidate);
    const archive = path.join(candidate, source.archive.relativeArchive);
    if (verifyOfficialCopy(candidate, archive) !== codeHash) {
        const message = reused
            ? "official macOS backup does not match the source signature"
            : "source signature changed while copying the official app";
        throw new Error(message);
    }
    if (!reused) fs.renameSync(candidate, destination);
}

function stageEmbeddedPatch(source: Detection, framework: string): InstallState {
    const codeHash = verifyOfficialCopy(source.appDir, source.archive.archivePath);
    verifyEmbeddedIntegrity(source, framework);
    assertUnpatched(source);
    const backup = officialBackup(codeHash);
    backUpOfficialBundle(source, backup, codeHash);
    dittoBundle(backup, macCandidate);
    const copy = detect(macCandidate);
    const binary = embeddedFramework(copy.appDir);
    if (!binary) throw new Error("verified macOS stock backup lost its framework digest");
    const integrity = verifyEmbeddedIntegrity(copy, binary);
    const backupPath = path.join(backup, source.archive.relativeArchive);
    const originalSha256 = sha256File(backupPath);
    patchStartupEntry(copy, backupPath, originalSha256);
    writeLink(linkFile(locateApp(copy.appDir).resourcesDir));
    updateEmbeddedIntegrity(copy, integrity);
    setIsolatedMacBundleIdentifier(copy.appDir);
    const patchedCodeHash = signEmbeddedCopy(copy.appDir, binary, macWorkspace);
    verifyEmbeddedIntegrity(copy, binary);
    const state = buildState(source, copy, originalSha256, backupPath);
    state.mac = { originalCodeHash: codeHash, patchedCodeHash };
    return state;
}

function withMacWorkspace<Result>(work: () => Result): Result {
    fs.mkdirSync(macWorkspace, { mode: 0o700 });
    try {
        return work();
    } catch (error) {
        recover(error, [finishMacCopy]);
    }
}

function unchangedEmbeddedMac(source: Detection, state: InstallState): InstallResult {
    if (
        requiresLoaderUpgrade(
            path.join(paths.testApp, state.files.archive.path),
            state.patchVersion,
        )
    )
        throw new Error("loader upgrade requires the verified original macOS build");
    activateInitialRelease();
    return { action: "unchanged", state, source, copy: detect(paths.testApp) };
}

function installEmbeddedMac(
    source: Detection,
    previous: InstallState | null,
    framework: string,
): InstallResult {
    const targetExists = hasBundle(paths.testApp);
    if (targetExists) {
        if (!previous?.mac) throw new Error("existing macOS app copy has no signed bundle receipt");
        verifyBundleState(paths.testApp, previous);
        if (previous.status === "installed") {
            const archive = path.join(paths.testApp, previous.files.archive.path);
            if (
                !requiresLoaderUpgrade(archive, previous.patchVersion) &&
                hasIsolatedMacBundleIdentifier(paths.testApp)
            )
                return unchangedEmbeddedMac(source, previous);
            const original = previous.mac.originalCodeHash;
            verifyBundleState(officialBackup(original), { ...previous, status: "removed" });
            if (verifyOfficialCopy(source.appDir, source.archive.archivePath) !== original)
                throw new Error("loader upgrade requires the original signed macOS build");
        }
    }
    activateInitialRelease();
    return withMacWorkspace(() => {
        const state = stageEmbeddedPatch(source, framework);
        publishMacCopy(state, targetExists);
        finishMacCopy();
        return { action: "patched", state, source, copy: detect(paths.testApp) };
    });
}

export function install(): InstallResult {
    assertTestCopyStopped();
    const source = detect(findSystemApp().appDir);
    if (source.platform !== "darwin") return installLegacy(source);
    return withRecoveredMacCopy((previous) => {
        assertTestCopyStopped();
        if (hasBundle(paths.testApp)) {
            const installedFramework = embeddedFramework(paths.testApp);
            if (!installedFramework && !previous?.mac) return installLegacy(source);
        }
        const framework = embeddedFramework(source.appDir);
        if (framework) return installEmbeddedMac(source, previous, framework);
        if (hasBundle(paths.testApp) && embeddedFramework(paths.testApp)) {
            if (previous?.status !== "installed" || !previous.mac) {
                throw new Error("embedded ASAR copy must be restored against a supported source");
            }
            verifyBundleState(paths.testApp, previous);
            return unchangedEmbeddedMac(source, previous);
        }
        return installLegacy(source);
    });
}

export function restoreEmbeddedMac(previous: InstallState): InstallState {
    const receipt = previous.mac;
    if (!receipt) throw new Error("missing macOS bundle receipt");
    const bundle = officialBackup(receipt.originalCodeHash);
    if (previous.backup.archive !== path.join(bundle, previous.files.archive.path)) {
        throw new Error("macOS backup path differs from the installation receipt");
    }
    verifyBundleState(paths.testApp, previous);
    if (previous.status === "removed") return previous;
    const state: InstallState = {
        ...previous,
        status: "removed",
        removedAt: new Date().toISOString(),
    };
    verifyBundleState(bundle, state);
    return withMacWorkspace(() => {
        dittoBundle(bundle, macCandidate);
        verifyBundleState(macCandidate, state);
        publishMacCopy(state, true);
        finishMacCopy();
        return state;
    });
}
