import * as fs from "node:fs";
import * as path from "node:path";
import { copyFilesIssue } from "../i18n/command/copyFiles.js";
import { sha256File } from "./asar.js";
import {
    assertIsolatedPath,
    assertMacMetadataAvailable,
    assertTestCopyStopped,
    copyFile,
    linkFile,
    restoreMacMetadata,
} from "./copy.js";
import {
    assertBackupDigest,
    type InstallState,
    readState,
    restoreEmbeddedMac,
    withRecoveredMacCopy,
    writeState,
} from "./install.js";

export interface RestoreResult {
    state: InstallState;
    archiveHash: string;
}

function restoreCopy(state: InstallState | null): RestoreResult {
    assertTestCopyStopped();
    if (!state) throw copyFilesIssue("empty");
    const { path: relativeArchive, originalSha256, patchedSha256 } = state.files.archive;
    if (state.mac) return { state: restoreEmbeddedMac(state), archiveHash: originalSha256 };
    const archivePath = path.join(state.target.path, relativeArchive);
    assertIsolatedPath(archivePath);
    const backupPath = state.backup.archive;
    if (!fs.existsSync(backupPath)) throw copyFilesIssue("backup", { path: backupPath });
    if (path.resolve(archivePath) === path.resolve(backupPath)) {
        throw copyFilesIssue("sameFile");
    }
    assertBackupDigest(state);
    const currentHash = sha256File(archivePath);
    if (currentHash !== patchedSha256 && currentHash !== originalSha256) {
        throw copyFilesIssue("changed");
    }
    const link = linkFile(path.dirname(archivePath));
    assertIsolatedPath(link);
    assertMacMetadataAvailable(backupPath);
    const restored = `${archivePath}.restore`;
    assertIsolatedPath(restored);
    copyFile(backupPath, restored);
    fs.renameSync(restored, archivePath);
    fs.rmSync(link, { force: true });
    restoreMacMetadata(state.target.path, backupPath);
    const hash = sha256File(archivePath);
    if (hash !== originalSha256) {
        throw copyFilesIssue("hash");
    }
    state.status = "removed";
    state.removedAt = new Date().toISOString();
    writeState(state);
    return { state, archiveHash: hash };
}

export function restore(): RestoreResult {
    if (process.platform === "darwin") return withRecoveredMacCopy(restoreCopy);
    return restoreCopy(readState());
}
