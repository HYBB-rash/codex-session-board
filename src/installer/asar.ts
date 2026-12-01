import * as crypto from "node:crypto";
import * as fs from "node:fs";

export { sha256File } from "./file-hash.js";

export const BLOCK_SIZE = 4 * 1024 * 1024;

export interface AsarIntegrity {
    algorithm: "SHA256";
    hash: string;
    blockSize: number;
    blocks: string[];
}

export interface AsarFileNode {
    offset: string;
    size: number;
    integrity?: AsarIntegrity;
    executable?: boolean;
    unpacked?: boolean;
}

export interface AsarDirectoryNode {
    files: Record<string, AsarNode>;
}

export type AsarNode = AsarFileNode | AsarDirectoryNode;

export interface Archive {
    fd: number;
    size: number;
    header: AsarDirectoryNode;
    dataStart: number;
}

function isHeader(value: unknown): value is AsarDirectoryNode {
    if (typeof value !== "object" || value === null || !("files" in value)) return false;
    const files = value.files;
    return typeof files === "object" && files !== null && !Array.isArray(files);
}

export function integrityFor(buffer: Buffer): AsarIntegrity {
    const blocks: string[] = [];
    for (let offset = 0; offset < buffer.length; offset += BLOCK_SIZE) {
        blocks.push(
            crypto
                .createHash("sha256")
                .update(buffer.subarray(offset, Math.min(offset + BLOCK_SIZE, buffer.length)))
                .digest("hex"),
        );
    }
    return {
        algorithm: "SHA256",
        hash: crypto.createHash("sha256").update(buffer).digest("hex"),
        blockSize: BLOCK_SIZE,
        blocks,
    };
}

export function encodeHeader(headerObject: AsarDirectoryNode): Buffer {
    const json = Buffer.from(JSON.stringify(headerObject));
    const jsonLength = json.length;
    const payloadSize = (4 + jsonLength + 3) & ~3;
    const headerPickleLength = 4 + payloadSize;
    const header = Buffer.alloc(8 + headerPickleLength);
    header.writeUInt32LE(4, 0);
    header.writeUInt32LE(headerPickleLength, 4);
    header.writeUInt32LE(payloadSize, 8);
    header.writeUInt32LE(jsonLength, 12);
    json.copy(header, 16);
    return header;
}

function readHeaderFromFd(fd: number) {
    const prefix = Buffer.alloc(16);
    if (fs.readSync(fd, prefix, 0, 16, 0) !== 16) {
        throw new Error("asar header is shorter than 16 bytes");
    }
    if (prefix.readUInt32LE(0) !== 4) {
        throw new Error("asar size pickle is not a uint32");
    }
    const headerPickleLength = prefix.readUInt32LE(4);
    const payloadSize = prefix.readUInt32LE(8);
    const jsonLength = prefix.readUInt32LE(12);
    if (headerPickleLength !== 4 + payloadSize) {
        throw new Error("asar header pickle size does not match its payload");
    }
    if (payloadSize !== ((4 + jsonLength + 3) & ~3)) {
        throw new Error("asar header string is not aligned");
    }
    const jsonBuffer = Buffer.alloc(jsonLength);
    if (fs.readSync(fd, jsonBuffer, 0, jsonLength, 16) !== jsonLength) {
        throw new Error("asar header json was truncated");
    }
    const parsed: unknown = JSON.parse(jsonBuffer.toString("utf8"));
    if (!isHeader(parsed)) throw new Error("asar header is not a directory");
    return {
        header: parsed,
        dataStart: 8 + headerPickleLength,
        jsonBuffer,
    };
}

function withArchiveFile<Result>(archivePath: string, read: (fd: number) => Result): Result {
    const fd = fs.openSync(archivePath, "r");
    try {
        return read(fd);
    } finally {
        fs.closeSync(fd);
    }
}

export function withArchive<Result>(archivePath: string, read: (archive: Archive) => Result) {
    return withArchiveFile(archivePath, (fd) => {
        const { header, dataStart } = readHeaderFromFd(fd);
        return read({ fd, size: fs.fstatSync(fd).size, header, dataStart });
    });
}

export function lookup(header: AsarDirectoryNode, entryPath: string): AsarNode | null {
    const parts = entryPath.split("/").filter(Boolean);
    let node: AsarNode = header;
    for (const part of parts) {
        if (!("files" in node)) return null;
        const child: AsarNode | undefined = node.files[part];
        if (!child) return null;
        node = child;
    }
    return node;
}

function archiveFile(archive: Archive, entryPath: string): AsarFileNode {
    const node = lookup(archive.header, entryPath);
    if (!node || "files" in node) {
        throw new Error(`asar entry is not a file: ${entryPath}`);
    }
    return node;
}

export function readEntry(archive: Archive, entryPath: string): Buffer {
    return readFile(archive, entryPath, archiveFile(archive, entryPath));
}

function readFile(archive: Archive, entryPath: string, node: AsarFileNode): Buffer {
    const size = node.size;
    const offset = Number(node.offset);
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size)) {
        throw new Error(`asar entry has an unreadable offset: ${entryPath}`);
    }
    const data = Buffer.alloc(size);
    const position = archive.dataStart + offset;
    if (fs.readSync(archive.fd, data, 0, size, position) !== size) {
        throw new Error(`asar entry was truncated: ${entryPath}`);
    }
    return data;
}

export function sha256ArchiveHeader(filePath: string): string {
    return withArchiveFile(filePath, (fd) => {
        const { jsonBuffer } = readHeaderFromFd(fd);
        return crypto.createHash("sha256").update(jsonBuffer).digest("hex");
    });
}

export type EntryTransform = readonly [entryPath: string, transform: (current: Buffer) => Buffer];

function patchArchiveEntries(archive: Archive, transforms: Iterable<EntryTransform>) {
    let dataEnd = archive.size - archive.dataStart;
    const visited = new Set<string>();
    const results: (Buffer | undefined)[] = [];
    for (const [entryPath, transform] of transforms) {
        if (visited.has(entryPath)) throw new Error(`duplicate asar entry: ${entryPath}`);
        visited.add(entryPath);
        const node = archiveFile(archive, entryPath);
        const current = readFile(archive, entryPath, node);
        const bytes = Buffer.from(transform(current));
        const changed = !bytes.equals(current);
        if (changed) {
            node.offset = String(dataEnd);
            node.size = bytes.length;
            node.integrity = integrityFor(bytes);
            dataEnd += bytes.length;
        }
        results.push(changed ? bytes : undefined);
    }
    return results;
}

function writePatchedArchive(archive: Archive, archivePath: string, changed: Buffer[]): void {
    const nextPath = `${archivePath}.codex-enhancer-next`;
    const output = fs.openSync(nextPath, "w", 0o644);
    try {
        fs.writeSync(output, encodeHeader(archive.header));
        const buffer = Buffer.alloc(1024 * 1024);
        let position = archive.dataStart;
        while (position < archive.size) {
            const read = fs.readSync(
                archive.fd,
                buffer,
                0,
                Math.min(buffer.length, archive.size - position),
                position,
            );
            if (read <= 0) throw new Error("asar data section ended early");
            fs.writeSync(output, buffer, 0, read);
            position += read;
        }
        for (const bytes of changed) fs.writeSync(output, bytes);
    } catch (error) {
        fs.closeSync(output);
        fs.rmSync(nextPath, { force: true });
        throw error;
    }
    fs.closeSync(output);
    fs.renameSync(nextPath, archivePath);
}

export function patchEntries(archivePath: string, transforms: Iterable<EntryTransform>) {
    return withArchive(archivePath, (archive) => {
        const results = patchArchiveEntries(archive, transforms);
        const changed = results.filter((result) => result !== undefined);
        if (changed.length) writePatchedArchive(archive, archivePath, changed);
        return results;
    });
}

export function entryIncludes(archivePath: string, entryPath: string, needle: Buffer): boolean {
    return withArchive(archivePath, (archive) => readEntry(archive, entryPath).includes(needle));
}

export function listAsarFiles(resourcesDir: string): string[] {
    return fs
        .readdirSync(resourcesDir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".asar"))
        .map((entry) => entry.name);
}
