import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";

export function readPrivateJson(path: string, maximumBytes: number, invalid: string) {
    let fd: number;
    try {
        fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
    }
    try {
        const stat = fstatSync(fd);
        if (
            !stat.isFile() ||
            stat.uid !== process.getuid?.() ||
            stat.mode & 0o077 ||
            stat.size > maximumBytes
        )
            throw new Error(invalid);
        return { value: JSON.parse(readFileSync(fd, "utf8")) as unknown, modifiedAt: stat.mtimeMs };
    } finally {
        closeSync(fd);
    }
}
