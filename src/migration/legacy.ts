import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { migrationIssue, migrationPathError } from "../i18n/wire/migration.js";
import { isSha256 } from "../installer/file-hash.js";
import { writePrivateFile } from "../installer/system-files.js";
import { object } from "../object.js";
import { databaseName, existingDatabase, snapshotDatabase } from "./database.js";
import {
    assertAbsent,
    canonicalLeaf,
    canonicalSource,
    digest,
    directory,
    inspect,
    readRegular,
    regularFile,
} from "./files.js";

const hostsDirectory = "remote-hosts";
const sourceSidecars = ["source.json", "scan-progress.json"] as const;
const configName = "config.json";
const receiptName = "migration.json";
const snapshotName = "snapshot";

export interface LegacyMigrationOptions {
    sourceConfig: string;
    destination: string;
    defaultSourceData?: string;
}

interface Source {
    data: string;
    config: Buffer;
}

function defaultDataPath(): string {
    const { XDG_DATA_HOME: xdg } = process.env;
    return join(
        xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".local", "share"),
        "codex-session-board",
    );
}

interface FileReceipt {
    name: string;
    sha256: string;
}

export interface LegacyMigrationReceipt {
    version: 1;
    id: string;
    consistency: "per_database";
    mainDatabase: boolean;
    remoteHosts: string[];
    files: FileReceipt[];
}

export interface LegacyMigration {
    directory: string;
    receipt: LegacyMigrationReceipt;
}

function loadSource(options: LegacyMigrationOptions): Source {
    const configPath = canonicalSource(options.sourceConfig);
    const config = readRegular(configPath);
    const value = object<"data_dir">(JSON.parse(config.toString("utf8")));
    if (!value) throw new Error(migrationIssue.object);
    const data = value.data_dir ?? options.defaultSourceData ?? defaultDataPath();
    if (typeof data !== "string" || !data.trim()) throw new Error(migrationIssue.data);
    const source = canonicalSource(resolve(dirname(configPath), data));
    directory(source);
    return { data: source, config };
}

async function copyDatabase(
    source: string,
    destination: string,
    relative: string,
    files: FileReceipt[],
) {
    const from = join(source, relative);
    const to = join(destination, relative);
    if (!existingDatabase(from)) return false;
    await snapshotDatabase(from, to);
    files.push({ name: relative, sha256: digest(to) });
    return true;
}

function writeReceiptFile(stage: string, name: string, contents: Buffer, files: FileReceipt[]) {
    const target = join(stage, name);
    writePrivateFile(target, contents);
    files.push({ name, sha256: digest(target) });
}

async function copyHosts(
    source: string,
    destination: string,
    files: FileReceipt[],
): Promise<string[]> {
    const root = join(source, hostsDirectory);
    if (!directory(root)) return [];
    const hosts = readdirSync(root, { withFileTypes: true }).sort((left, right) =>
        left.name.localeCompare(right.name),
    );
    const names: string[] = [];
    mkdirSync(join(destination, hostsDirectory), { mode: 0o700 });
    for (const host of hosts) {
        const hostPath = join(root, host.name);
        if (!inspect(hostPath)?.isDirectory()) continue;
        if (!isSha256(host.name)) throw migrationPathError("identity", host.name);
        const relative = join(hostsDirectory, host.name);
        mkdirSync(join(destination, relative), { mode: 0o700 });
        await copyDatabase(source, destination, join(relative, databaseName), files);
        for (const sidecar of sourceSidecars) {
            const name = join(relative, sidecar);
            const path = join(source, name);
            if (regularFile(path)) writeReceiptFile(destination, name, readRegular(path), files);
        }
        names.push(host.name);
    }
    return names;
}

async function prepare(source: Source, stage: string): Promise<LegacyMigrationReceipt> {
    const files: FileReceipt[] = [];
    writeReceiptFile(stage, configName, source.config, files);
    const mainDatabase = await copyDatabase(source.data, stage, databaseName, files);
    const remoteHosts = await copyHosts(source.data, stage, files);
    const receipt: LegacyMigrationReceipt = {
        version: 1,
        id: randomUUID(),
        consistency: "per_database",
        mainDatabase,
        remoteHosts,
        files,
    };
    writePrivateFile(join(stage, receiptName), `${JSON.stringify(receipt, null, 4)}\n`);
    return receipt;
}

function publishDirectory(source: string, parent: string, name: string) {
    const destination = join(parent, name);
    try {
        renameSync(source, destination);
        return destination;
    } catch (error) {
        rmdirSync(parent);
        throw error;
    }
}

export async function migrateLegacyBoard(
    options: LegacyMigrationOptions,
): Promise<LegacyMigration> {
    const destination = canonicalLeaf(options.destination);
    assertAbsent(destination);
    const source = loadSource(options);
    const targetWithinSource = relative(source.data, destination);
    if (
        !targetWithinSource ||
        (targetWithinSource !== ".." && !targetWithinSource.startsWith(`..${sep}`))
    ) {
        throw new Error(migrationIssue.destination);
    }
    const stage = mkdtempSync(join(dirname(destination), ".board-migration-"));
    try {
        const receipt = await prepare(source, stage);
        mkdirSync(destination, { mode: 0o700 });
        return { directory: publishDirectory(stage, destination, snapshotName), receipt };
    } finally {
        rmSync(stage, { recursive: true, force: true });
    }
}

function allowedReceiptFile(name: unknown, hosts: ReadonlySet<string>): name is string {
    if (name === configName || name === databaseName) return true;
    if (typeof name !== "string") return false;
    const [folder, host, file, rest] = name.split("/");
    return (
        folder === hostsDirectory &&
        host !== undefined &&
        hosts.has(host) &&
        (file === databaseName || sourceSidecars.some((sidecar) => sidecar === file)) &&
        rest === undefined
    );
}

function validReceipt(value: unknown): value is LegacyMigrationReceipt {
    if (!value || typeof value !== "object") return false;
    const entry = value as Partial<LegacyMigrationReceipt>;
    if (
        entry.version !== 1 ||
        typeof entry.id !== "string" ||
        !/^[0-9a-f-]{36}$/.test(entry.id) ||
        entry.consistency !== "per_database" ||
        typeof entry.mainDatabase !== "boolean" ||
        !Array.isArray(entry.remoteHosts) ||
        !entry.remoteHosts.every(isSha256) ||
        !Array.isArray(entry.files)
    )
        return false;
    const hosts = new Set(entry.remoteHosts);
    const names = new Set(entry.files.map((file) => file?.name));
    return (
        hosts.size === entry.remoteHosts.length &&
        names.size === entry.files.length &&
        names.has(configName) &&
        names.has(databaseName) === entry.mainDatabase &&
        entry.files.every((file) => allowedReceiptFile(file?.name, hosts) && isSha256(file.sha256))
    );
}

export function readLegacyMigration(destination: string): LegacyMigration {
    const root = canonicalLeaf(destination);
    const snapshot = join(root, snapshotName);
    if (!directory(root) || !directory(snapshot)) throw new Error(migrationIssue.notPublished);
    const receipt: unknown = JSON.parse(readRegular(join(snapshot, receiptName)).toString("utf8"));
    if (!validReceipt(receipt)) throw new Error(migrationIssue.receipt);
    return { directory: snapshot, receipt };
}

export function verifyLegacyMigration(migration: LegacyMigration): void {
    for (const host of migration.receipt.remoteHosts) {
        const parent = join(migration.directory, hostsDirectory);
        if (!directory(parent) || !directory(join(parent, host)))
            throw migrationPathError("host", host);
    }
    for (const file of migration.receipt.files) {
        if (digest(join(migration.directory, file.name)) !== file.sha256) {
            throw migrationPathError("changed", file.name);
        }
    }
}

function assertManagedDirectory(migration: LegacyMigration): void {
    const root = dirname(migration.directory);
    if (readdirSync(root).some((entry) => entry !== snapshotName))
        throw new Error(migrationIssue.extra);
    const { files, remoteHosts } = migration.receipt;
    const allowed = new Set([receiptName, ...files.map(({ name }) => name)]);
    const hostPaths = remoteHosts.map((host) => join(hostsDirectory, host));
    const directories = new Set([hostsDirectory, ...hostPaths]);
    const check = (relativeName: string): void => {
        const absolute = join(migration.directory, relativeName);
        for (const child of readdirSync(absolute)) {
            const name = join(relativeName, child);
            if (allowed.has(name)) continue;
            if (!directories.has(name) || !directory(join(migration.directory, name)))
                throw migrationPathError("extra", name);
            check(name);
        }
    };
    check("");
}

export function rollbackLegacyMigration(destination: string, id: string): string {
    const migration = readLegacyMigration(destination);
    if (migration.receipt.id !== id) throw new Error(migrationIssue.identifier);
    verifyLegacyMigration(migration);
    assertManagedDirectory(migration);
    const source = dirname(migration.directory);
    const retained = mkdtempSync(join(dirname(source), ".board-migration-rollback-"));
    return publishDirectory(source, retained, "migration");
}
