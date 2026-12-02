import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { allowErrno } from "../../installer/system-files.js";

export function readPrivateJson(path: string, maximumBytes: number, invalid: string) {
    const flags = constants.O_RDONLY | constants.O_NOFOLLOW;
    const opened = allowErrno(() => openSync(path, flags), "ENOENT");
    if (!opened) return null;
    const { value: fd } = opened;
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
