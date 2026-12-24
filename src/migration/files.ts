import { constants, lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { migrationPathError } from "../i18n/wire/migration.js";
import { sha256File } from "../installer/file-hash.js";
import { allowErrno } from "../installer/system-files.js";

export function inspect(path: string) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) throw migrationPathError("symlink", path);
    return stat;
}

function existsAs(path: string, check: "isDirectory" | "isFile"): boolean {
    const stat = inspect(path);
    if (stat && !stat[check]()) throw migrationPathError(check, path);
    return stat !== undefined;
}

export const directory = (path: string) => existsAs(path, "isDirectory");
export const regularFile = (path: string) => existsAs(path, "isFile");

export function canonicalLeaf(path: string): string {
    const absolute = resolve(path);
    const parent = dirname(absolute);
    if (absolute === parent) return absolute;
    const canonical = allowErrno(() => realpathSync(parent), "ENOENT");
    return join(canonical ? canonical.value : canonicalLeaf(parent), basename(absolute));
}

export function canonicalSource(path: string): string {
    const absolute = resolve(path);
    const canonical = allowErrno(() => realpathSync(absolute), "ENOENT");
    if (canonical) return canonical.value;
    const supplied = canonicalLeaf(absolute);
    inspect(supplied);
    return supplied;
}

export function assertAbsent(path: string): void {
    if (inspect(path)) throw migrationPathError("exists", path);
}

export function readRegular(path: string): Buffer {
    if (!regularFile(path)) throw migrationPathError("source", path);
    return readFileSync(path, { flag: constants.O_RDONLY | constants.O_NOFOLLOW });
}

export function digest(path: string): string {
    if (!regularFile(path)) throw migrationPathError("missing", path);
    return sha256File(path, undefined, constants.O_RDONLY | constants.O_NOFOLLOW);
}
