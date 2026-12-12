import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { dirname, join } from "node:path";

export function allowErrno<Result>(action: () => Result, ...codes: string[]) {
    try {
        return { value: action() };
    } catch (error) {
        if (!codes.includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        return null;
    }
}

export function linuxAppPids(app: string, installation: "copy" | "system"): string[] {
    const copy = installation === "copy";
    const launcher = join(app, "codex-launcher");
    const reaper = join(app, ".codex-linux", "node-repl-reaper.sh");
    const inApp = (value: string) => value.startsWith(`${app}/`);
    const copyRunning = (args: string[]) =>
        !(args[1] === reaper && args[2] === app && args[3] === "watch") && args.some(inApp);
    const pids = fs.readdirSync("/proc").filter((pid) => /^\d+$/.test(pid));
    const candidates = copy ? pids.filter((pid) => pid !== String(process.pid)) : pids;
    return candidates.filter((pid) => {
        const directory = `/proc/${pid}`;
        const argv = () => fs.readFileSync(`${directory}/cmdline`, "utf8").split("\0");
        try {
            if (copy) return copyRunning(argv());
            return inApp(fs.readlinkSync(`${directory}/exe`)) || argv().includes(launcher);
        } catch (error) {
            if (copy) return false;
            const errno = (error as NodeJS.ErrnoException).code ?? "";
            if (["EACCES", "EPERM"].includes(errno)) return argv().some(inApp);
            if (!["ENOENT", "ESRCH"].includes(errno)) throw error;
            return false;
        }
    });
}

export function processLog(file: string) {
    return (event: string, detail: object = {}): void => {
        fs.mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
        const line = `${JSON.stringify({ at: new Date().toISOString(), event, ...detail })}\n`;
        fs.appendFileSync(file, line, { mode: 0o600 });
    };
}

export function withFileDescriptor<Result>(
    path: string,
    flags: string | number,
    operation: (file: number) => Result,
    files: Pick<typeof fs, "openSync" | "closeSync"> = fs,
): Result {
    const file = files.openSync(path, flags);
    try {
        return operation(file);
    } finally {
        files.closeSync(file);
    }
}

type FileReader = Pick<typeof fs, "readSync">;
type FileExtent = { dataStart: number; size: number; truncated: string };

export function* fileChunks(file: number, files: FileReader, extent?: FileExtent) {
    const buffer = Buffer.alloc(1024 * 1024);
    const end = extent?.size ?? Infinity;
    for (let offset = extent?.dataStart ?? 0; offset < end; ) {
        const maximum = Math.min(buffer.length, end - offset);
        const length = files.readSync(file, buffer, 0, maximum, offset);
        if (length <= 0) {
            if (extent) throw new Error(extent.truncated);
            return;
        }
        yield buffer.subarray(0, length);
        offset += length;
    }
}

export function readExactBytes(file: number, length: number, position: number, error: string) {
    const bytes = Buffer.alloc(length);
    if (fs.readSync(file, bytes, 0, length, position) !== length) throw new Error(error);
    return bytes;
}

export function writePrivateFile(path: string, contents: Buffer | string): void {
    fs.writeFileSync(path, contents, { flag: "wx", mode: 0o600, flush: true });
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

export function atomicWrite(target: string, value: unknown): void {
    fs.mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    replacePrivateJson(target, value);
}

export function withRecordLock<T>(file: string, update: () => T): T {
    fs.mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const lock = `${file}.lock.sqlite`;
    allowErrno(() => fs.closeSync(fs.openSync(lock, "wx", 0o600)), "EEXIST");
    const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const database = new sqlite.DatabaseSync(lock);
    try {
        database.exec("PRAGMA busy_timeout = 1000; BEGIN IMMEDIATE");
        return update();
    } finally {
        database.close();
    }
}

export function replacePrivateJson(target: string, value: unknown): void {
    const file = `${target}.${randomUUID()}.tmp`;
    try {
        publishFile(file, target, JSON.stringify(value), 0o600);
    } catch (error) {
        allowErrno(() => fs.unlinkSync(file), "ENOENT");
        throw error;
    }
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
