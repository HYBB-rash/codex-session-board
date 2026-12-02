import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { fileChunks, withFileDescriptor } from "./system-files.js";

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
    const read = (file: number) => {
        for (const chunk of fileChunks(file, fileSystem)) hash.update(chunk);
    };
    withFileDescriptor(filePath, flags, read, fileSystem);
    return hash.digest("hex");
}
