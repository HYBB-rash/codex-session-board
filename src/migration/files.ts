import { constants, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { sha256File } from "../installer/file-hash.js";

export function inspect(path: string) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) throw new Error(`迁移路径包含符号链接：${path}`);
    return stat;
}

function existsAs(path: string, check: "isDirectory" | "isFile", label: string): boolean {
    const stat = inspect(path);
    if (stat && !stat[check]()) throw new Error(`迁移路径不是${label}：${path}`);
    return stat !== undefined;
}

export const directory = (path: string) => existsAs(path, "isDirectory", "目录");
export const regularFile = (path: string) => existsAs(path, "isFile", "普通文件");

export function canonicalLeaf(path: string): string {
    const absolute = resolve(path);
    const parent = dirname(absolute);
    if (absolute === parent) return absolute;
    try {
        return join(realpathSync(parent), basename(absolute));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        return join(canonicalLeaf(parent), basename(absolute));
    }
}

export function canonicalSource(path: string): string {
    const absolute = resolve(path);
    try {
        return realpathSync(absolute);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        const supplied = canonicalLeaf(absolute);
        inspect(supplied);
        return supplied;
    }
}

export function assertAbsent(path: string): void {
    if (inspect(path)) throw new Error(`迁移目标已经存在，不会覆盖：${path}`);
}

export function readRegular(path: string): Buffer {
    if (!regularFile(path)) throw new Error(`迁移源文件不存在：${path}`);
    return readFileSync(path, { flag: constants.O_RDONLY | constants.O_NOFOLLOW });
}

export function writePrivate(path: string, contents: Buffer | string): void {
    writeFileSync(path, contents, { flag: "wx", mode: 0o600, flush: true });
}

export function digest(path: string): string {
    if (!regularFile(path)) throw new Error(`迁移文件不存在：${path}`);
    return sha256File(path, undefined, constants.O_RDONLY | constants.O_NOFOLLOW);
}
