import { writeFileSync } from "node:fs";
import { type AsarDirectoryNode, encodeHeader, integrityFor } from "../asar.js";

export function createArchive(
    file: string,
    files: readonly { path: string; data: Buffer | string }[],
): void {
    const directory: AsarDirectoryNode = { files: {} };
    const chunks: Buffer[] = [];
    let offset = 0;
    for (const { path, data } of files) {
        const parts = path.split("/");
        const name = parts.pop();
        if (name === undefined) throw new Error(`fixture archive file path is empty: ${path}`);
        let folder = directory;
        for (const part of parts) {
            const child = folder.files[part] ?? { files: {} };
            if (!("files" in child)) throw new Error(`fixture path is not a directory: ${path}`);
            folder.files[part] = child;
            folder = child;
        }
        const bytes = Buffer.from(data);
        folder.files[name] = {
            offset: String(offset),
            size: bytes.length,
            integrity: integrityFor(bytes),
        };
        chunks.push(bytes);
        offset += bytes.length;
    }
    writeFileSync(file, Buffer.concat([encodeHeader(directory), ...chunks]));
}
