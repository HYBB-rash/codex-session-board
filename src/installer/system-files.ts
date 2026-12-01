import * as fs from "node:fs";
import { join } from "node:path";

export function withFileDescriptor<Result>(
    path: string,
    flags: string | number,
    operation: (file: number) => Result,
): Result {
    const file = fs.openSync(path, flags);
    try {
        return operation(file);
    } finally {
        fs.closeSync(file);
    }
}

export function readExactBytes(file: number, length: number, position: number, error: string) {
    const bytes = Buffer.alloc(length);
    if (fs.readSync(file, bytes, 0, length, position) !== length) throw new Error(error);
    return bytes;
}

export function publishFile(
    staging: string,
    destination: string,
    contents: string | Buffer,
    mode: number,
    flag: "wx" | "w" = "wx",
): void {
    fs.writeFileSync(staging, contents, { flag, mode, flush: true });
    fs.renameSync(staging, destination);
}

export function syncPath(item: string): void {
    withFileDescriptor(item, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW, fs.fsyncSync);
}

export function withTemporaryDirectorySync<Result>(
    prefix: string,
    operation: (directory: string) => Result,
): Result {
    const directory = fs.mkdtempSync(prefix);
    try {
        return operation(directory);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
}

export function setSystemReleasePermissions(directory: string, sync = false): void {
    const members = fs.readdirSync(directory, { recursive: true, withFileTypes: true });
    for (const member of members) {
        const installed = join(member.parentPath, member.name);
        fs.chownSync(installed, 0, 0);
        const executable = member.isDirectory() || member.name === "codex-session-board.js";
        fs.chmodSync(installed, executable ? 0o755 : 0o644);
        if (sync && !member.isDirectory()) syncPath(installed);
    }
    if (!sync) return;
    for (const member of members.reverse()) {
        if (member.isDirectory()) syncPath(join(member.parentPath, member.name));
    }
    syncPath(directory);
}
