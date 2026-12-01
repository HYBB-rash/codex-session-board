import { createHash } from "node:crypto";
import * as fs from "node:fs";

export function isSha256(value: unknown): value is string {
    return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

export function sha256(contents: string | Buffer): string {
    return createHash("sha256").update(contents).digest("hex");
}

export function sha256File(
    filePath: string,
    fileSystem: Pick<typeof fs, "openSync" | "readSync" | "closeSync"> = fs,
    flags: string | number = "r",
): string {
    const hash = createHash("sha256");
    const fd = fileSystem.openSync(filePath, flags);
    try {
        const buffer = Buffer.alloc(1024 * 1024);
        let position = 0;
        while (true) {
            const read = fileSystem.readSync(fd, buffer, 0, buffer.length, position);
            if (read === 0) break;
            hash.update(buffer.subarray(0, read));
            position += read;
        }
    } finally {
        fileSystem.closeSync(fd);
    }
    return hash.digest("hex");
}
