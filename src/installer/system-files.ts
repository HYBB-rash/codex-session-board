import * as fs from "node:fs";
import { join } from "node:path";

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
    const file = fs.openSync(item, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
        fs.fsyncSync(file);
    } finally {
        fs.closeSync(file);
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
