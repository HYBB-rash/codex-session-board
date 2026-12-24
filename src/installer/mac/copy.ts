import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { macCheckIssue } from "../../i18n/command/macCheck.js";
import { sha256File } from "../asar.js";
import { assertIsolatedPath, assertSeparateFromSource } from "../copy.js";
import type { InstallState } from "../install.js";
import * as paths from "../paths.js";
import { withDirectoryLock } from "../release/store.js";
import { publishFile } from "../system-files.js";
import { verifyMacSignature, verifyOfficialCopy } from "./signing.js";

export const macWorkspace = path.join(paths.stateDir, ".mac-copy");
export const macCandidate = path.join(macWorkspace, "candidate.app");
export const macPending = path.join(macWorkspace, "pending.json");
const displaced = path.join(macWorkspace, "previous.app");

export function withMacCopyLock<Result>(source: string, operation: () => Result): Result {
    assertSeparateFromSource(paths.stateDir, source);
    fs.mkdirSync(paths.stateDir, { recursive: true, mode: 0o700 });
    return withDirectoryLock(path.join(paths.stateDir, ".mac-copy-lock"), operation);
}

export function hasBundle(entry: string): boolean {
    const stat = fs.lstatSync(entry, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw macCheckIssue("directory", { path: entry });
    return Boolean(stat);
}

export function dittoBundle(source: string, destination: string): void {
    if (hasBundle(destination)) throw macCheckIssue("conflict", { path: destination });
    execFileSync("/usr/bin/ditto", [source, destination], { stdio: "inherit" });
}

export function officialBackup(codeHash: string): string {
    if (!/^[a-f0-9]{40}$/.test(codeHash)) throw macCheckIssue("signature");
    return path.join(paths.backupDir, `mac-${codeHash}.app`);
}

export function verifyBundleState(bundle: string, state: InstallState): void {
    const receipt = state.mac;
    if (!receipt) throw macCheckIssue("receipt");
    const { path: relativeArchive, originalSha256, patchedSha256 } = state.files.archive;
    const archive = path.join(bundle, relativeArchive);
    const removed = state.status === "removed";
    const expectedArchive = removed ? originalSha256 : patchedSha256;
    if (!hasBundle(bundle) || sha256File(archive) !== expectedArchive) {
        throw macCheckIssue("archive", { path: bundle });
    }
    const signature = removed ? verifyOfficialCopy(bundle, archive) : verifyMacSignature(bundle);
    const expectedCodeHash = removed ? receipt.originalCodeHash : receipt.patchedCodeHash;
    if (signature !== expectedCodeHash) throw macCheckIssue("mismatch");
}

export function recoverMacCopy(
    source: string,
    readPending: () => InstallState | null,
    persist: (state: InstallState) => void,
): void {
    if (!hasBundle(macWorkspace)) return;
    assertIsolatedPath(paths.testApp, source);
    const pending = readPending();
    const candidate = hasBundle(macCandidate);
    const target = hasBundle(paths.testApp);
    const previous = hasBundle(displaced);
    if (pending && !candidate) {
        if (!target) throw macCheckIssue("publish");
        verifyBundleState(paths.testApp, pending);
        try {
            persist(pending);
        } catch (error) {
            fs.renameSync(paths.testApp, macCandidate);
            if (previous) fs.renameSync(displaced, paths.testApp);
            clearMacWorkspace();
            throw error;
        }
    } else if (previous) {
        if (!pending || target) throw macCheckIssue("paths");
        fs.renameSync(displaced, paths.testApp);
    }
    clearMacWorkspace();
}

function clearMacWorkspace(): void {
    fs.rmSync(displaced, { recursive: true, force: true });
    fs.rmSync(macPending, { force: true });
    fs.rmSync(macWorkspace, { recursive: true });
}

export function publishMacCopy(state: InstallState, hadPrevious: boolean): void {
    assertIsolatedPath(paths.testApp, state.source.path);
    if (hasBundle(paths.testApp) !== hadPrevious) {
        throw macCheckIssue("changed");
    }
    publishFile(`${macPending}.next`, macPending, `${JSON.stringify(state, null, 2)}\n`, 0o600);
    if (hadPrevious) fs.renameSync(paths.testApp, displaced);
    fs.renameSync(macCandidate, paths.testApp);
}
