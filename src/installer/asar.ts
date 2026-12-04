import * as fs from "node:fs";
import { sha256 } from "./file-hash.js";
import { fileChunks, readExactBytes, withFileDescriptor } from "./system-files.js";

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
        blocks.push(sha256(buffer.subarray(offset, offset + BLOCK_SIZE)));
    }
    return {
        algorithm: "SHA256",
        hash: sha256(buffer),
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
    const prefix = readExactBytes(fd, 16, 0, "asar header is shorter than 16 bytes");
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
    const jsonBuffer = readExactBytes(fd, jsonLength, 16, "asar header json was truncated");
    const parsed: unknown = JSON.parse(jsonBuffer.toString("utf8"));
    if (!isHeader(parsed)) throw new Error("asar header is not a directory");
    return {
        header: parsed,
        dataStart: 8 + headerPickleLength,
        jsonBuffer,
    };
}

export function withArchive<Result>(archivePath: string, read: (archive: Archive) => Result) {
    return withFileDescriptor(archivePath, "r", (fd) => {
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
    const position = archive.dataStart + offset;
    return readExactBytes(archive.fd, size, position, `asar entry was truncated: ${entryPath}`);
}

export function sha256ArchiveHeader(filePath: string): string {
    return withFileDescriptor(filePath, "r", (fd) => sha256(readHeaderFromFd(fd).jsonBuffer));
}

export type EntryTransform = readonly [entryPath: string, transform: (current: Buffer) => Buffer];

export interface ArchiveDirectoryAddition {
    name: string;
    files: ReadonlyMap<string, Buffer>;
}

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
    return { results, dataEnd };
}

function appendDirectory(
    header: AsarDirectoryNode,
    { name, files }: ArchiveDirectoryAddition,
    offset: number,
): Buffer[] {
    const isName = (value: string) => /^[\w.-]+$/.test(value) && value !== "." && value !== "..";
    if (!isName(name) || Object.hasOwn(header.files, name))
        throw new Error(`asar directory cannot be added: ${name}`);
    const directory = Object.create(null) as Record<string, AsarFileNode>;
    for (const [filename, bytes] of files) {
        if (!isName(filename)) throw new Error(`invalid asar filename: ${filename}`);
        directory[filename] = {
            offset: String(offset),
            size: bytes.length,
            integrity: integrityFor(bytes),
        };
        offset += bytes.length;
    }
    Object.defineProperty(header.files, name, {
        value: { files: directory },
        enumerable: true,
    });
    return [...files.values()];
}

function writePatchedArchive(archive: Archive, archivePath: string, changed: Buffer[]): void {
    const nextPath = `${archivePath}.codex-enhancer-next`;
    const output = fs.openSync(nextPath, "w", 0o644);
    try {
        fs.writeSync(output, encodeHeader(archive.header));
        const extent = { ...archive, truncated: "asar data section ended early" };
        for (const chunk of fileChunks(archive.fd, fs, extent)) fs.writeSync(output, chunk);
        for (const bytes of changed) fs.writeSync(output, bytes);
    } catch (error) {
        fs.closeSync(output);
        fs.rmSync(nextPath, { force: true });
        throw error;
    }
    fs.closeSync(output);
    fs.renameSync(nextPath, archivePath);
}

export function patchEntries(
    archivePath: string,
    transforms: Iterable<EntryTransform>,
    addition?: ArchiveDirectoryAddition,
) {
    return withArchive(archivePath, (archive) => {
        const { results, dataEnd } = patchArchiveEntries(archive, transforms);
        const changed = results.filter((result) => result !== undefined);
        if (addition) changed.push(...appendDirectory(archive.header, addition, dataEnd));
        if (changed.length) writePatchedArchive(archive, archivePath, changed);
        return results;
    });
}

export function listAsarFiles(resourcesDir: string): string[] {
    return fs
        .readdirSync(resourcesDir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".asar"))
        .map((entry) => entry.name);
}
