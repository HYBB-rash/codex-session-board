import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { rpmStoreIssue } from "../../i18n/command/rpmStore.js";
import { sha256File } from "../asar.js";
import { hasStartupLoader, patchStartupArchive } from "../startup-archive.js";
import { publishFile, syncPath } from "../system-files.js";
import { type FileProof, fileProof, sameFileProof } from "./target.js";

export interface ArchiveTransaction {
    archive: string;
    backup: string;
    staged: string;
    receipt: string;
}

export interface ArchiveProof {
    original: FileProof;
    patched: FileProof;
    nextPatched?: FileProof;
}

export type ArchivePosition = "original" | "patched" | "unknown";

export function presentFile(item: string): boolean {
    const file = fs.lstatSync(item, { throwIfNoEntry: false });
    if (!file) return false;
    if (!file.isFile() || file.nlink !== 1) throw rpmStoreIssue("file", { path: item });
    return true;
}

function copyAttributes(source: string, destination: string, attributesOnly = false): void {
    execFileSync(
        "/usr/bin/cp",
        [
            "--preserve=all",
            attributesOnly ? "--attributes-only" : "--reflink=auto",
            "--",
            source,
            destination,
        ],
        { env: { PATH: "/usr/bin:/bin", LC_ALL: "C" }, stdio: ["ignore", "pipe", "pipe"] },
    );
    syncPath(destination);
}

function discard(file: string): void {
    if (!presentFile(file)) return;
    fs.unlinkSync(file);
    syncPath(path.dirname(file));
}

export function writeInstallationReceipt(receipt: string, value: object): void {
    const directory = path.dirname(receipt);
    const next = path.join(directory, `.receipt-${randomUUID()}`);
    try {
        publishFile(next, receipt, `${JSON.stringify(value, null, 2)}\n`, 0o644);
        syncPath(directory);
    } finally {
        discard(next);
    }
}

export function prepareArchive(
    transaction: ArchiveTransaction,
    entry: string,
    original: FileProof,
    loader: string,
): ArchiveProof {
    const { archive, backup, staged } = transaction;
    if (presentFile(backup) || presentFile(staged)) throw rpmStoreIssue("unfinished");
    if (!sameFileProof(fileProof(archive), original)) throw rpmStoreIssue("changed");
    if (hasStartupLoader(archive, entry)) throw rpmStoreIssue("loader");
    copyAttributes(archive, backup);
    syncPath(path.dirname(backup));
    return { original, patched: stageArchive(transaction, entry, original, loader) };
}

function stageArchive(
    { backup, staged }: ArchiveTransaction,
    entry: string,
    original: FileProof,
    loader: string,
): FileProof {
    assertBackup(backup, original);
    copyAttributes(backup, staged);
    patchStartupArchive(staged, entry, Buffer.from(loader), original.sha256);
    copyAttributes(backup, staged, true);
    syncPath(path.dirname(staged));
    const patched = fileProof(staged);
    if (!sameFileProof({ ...patched, sha256: original.sha256 }, original))
        throw rpmStoreIssue("metadata");
    return patched;
}

export function assertBackup(backup: string, original: FileProof): void {
    if (!presentFile(backup) || !sameFileProof(fileProof(backup), original))
        throw rpmStoreIssue("backup");
}

function matchingPatchedProof(actual: FileProof, proofs: ArchiveProof): FileProof | undefined {
    if (sameFileProof(actual, proofs.patched)) return proofs.patched;
    if (proofs.nextPatched && sameFileProof(actual, proofs.nextPatched)) return proofs.nextPatched;
    return undefined;
}

export function archivePosition(
    { archive }: ArchiveTransaction,
    proofs: ArchiveProof,
): ArchivePosition {
    if (!presentFile(archive)) return "unknown";
    const actual = fileProof(archive);
    if (matchingPatchedProof(actual, proofs)) return "patched";
    if (sameFileProof(actual, proofs.original)) return "original";
    return "unknown";
}

function replaceArchive(
    transaction: ArchiveTransaction,
    proofs: ArchiveProof,
    replacing: "original" | "patched",
    replacement: FileProof,
    assertStopped: () => void,
): void {
    const { archive, staged } = transaction;
    if (!presentFile(staged) || !sameFileProof(fileProof(staged), replacement))
        throw rpmStoreIssue("staged");
    if (archivePosition(transaction, proofs) !== replacing) throw rpmStoreIssue("preserved");
    assertStopped();
    fs.renameSync(staged, archive);
    syncPath(path.dirname(archive));
}

export function commitArchive(
    transaction: ArchiveTransaction,
    proofs: ArchiveProof,
    assertStopped: () => void,
): void {
    if (archivePosition(transaction, proofs) === "patched") return;
    replaceArchive(transaction, proofs, "original", proofs.patched, assertStopped);
}

export function restagePreparedArchive(
    transaction: ArchiveTransaction,
    installation: ArchiveProof & { entry: string },
    loader: string,
) {
    if (archivePosition(transaction, installation) !== "original") throw rpmStoreIssue("preserved");
    assertBackup(transaction.backup, installation.original);
    cleanArchiveStage(transaction);
    const patched = stageArchive(transaction, installation.entry, installation.original, loader);
    writeInstallationReceipt(transaction.receipt, {
        ...installation,
        patched,
        nextPatched: undefined,
    });
}

export function upgradeNativeArchive(
    transaction: ArchiveTransaction,
    installation: ArchiveProof & { entry: string },
    loader: string,
    verifyReplacement: () => void,
): void {
    const current = matchingPatchedProof(fileProof(transaction.archive), installation);
    if (!current) throw rpmStoreIssue("preserved");
    cleanArchiveStage(transaction);
    try {
        const patched = stageArchive(
            transaction,
            installation.entry,
            installation.original,
            loader,
        );
        const changed = !sameFileProof(current, patched);
        if (changed) {
            commitArchive(transaction, { original: current, patched }, () => {
                verifyReplacement();
                writeInstallationReceipt(transaction.receipt, {
                    ...installation,
                    patched: current,
                    nextPatched: patched,
                });
            });
        }
        if (installation.nextPatched || changed) {
            writeInstallationReceipt(transaction.receipt, {
                ...installation,
                patched,
                nextPatched: undefined,
            });
        }
    } finally {
        cleanArchiveStage(transaction);
    }
}

export function restoreArchive(
    transaction: ArchiveTransaction,
    proofs: ArchiveProof,
    assertStopped: () => void,
): void {
    const position = archivePosition(transaction, proofs);
    if (position === "original") return;
    if (position !== "patched") throw rpmStoreIssue("preserved");
    assertBackup(transaction.backup, proofs.original);
    discard(transaction.staged);
    copyAttributes(transaction.backup, transaction.staged);
    replaceArchive(transaction, proofs, "patched", proofs.original, assertStopped);
}

export function cleanArchiveStage(transaction: ArchiveTransaction): void {
    discard(transaction.staged);
    discard(`${transaction.staged}.codex-enhancer-next`);
}

export function discardArchiveBackup(transaction: ArchiveTransaction, expected: FileProof): void {
    if (presentFile(transaction.backup) && sha256File(transaction.backup) !== expected.sha256)
        throw rpmStoreIssue("savedBackup");
    discard(transaction.backup);
}
