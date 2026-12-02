import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { homedir } from "node:os";
import * as path from "node:path";
import { listAsarFiles, lookup, readEntry, withArchive } from "./asar.js";
import { extractPlist } from "./mac/plist.js";
import { withFileDescriptor } from "./system-files.js";

const FUSE_SENTINEL = "dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX";
const FUSE_NAMES = [
    "RunAsNode",
    "EnableCookieEncryption",
    "EnableNodeOptionsEnvironmentVariable",
    "EnableNodeCliInspectArguments",
    "EnableEmbeddedAsarIntegrityValidation",
    "OnlyLoadAppFromAsar",
    "LoadBrowserProcessSpecificV8Snapshot",
    "GrantFileProtocolExtraPrivileges",
    "WasmTrapHandlers",
];

export interface FuseInfo {
    version: number;
    states: string;
    flags: Record<string, boolean>;
}

export interface StartupArchive {
    archivePath: string;
    relativeArchive: string;
    main: string;
}

export interface SystemApp {
    appDir: string;
    startScript: string;
    binary: string;
    resourcesDir: string;
}

export interface Detection {
    appDir: string;
    platform: "linux" | "darwin";
    binary: string;
    codexVersion: string;
    chromiumVersion: string;
    runtimeType: string | null;
    rpm: string | null;
    fuses: FuseInfo | null;
    archive: StartupArchive;
}

function jsonFields<Fields extends object>(json: string): Fields | null {
    const value: unknown = JSON.parse(json);
    return typeof value === "object" && value !== null && !Array.isArray(value)
        ? (value as Fields)
        : null;
}

export function readAppMetadata(file: string, field: "version" | "runtimeName") {
    const value = jsonFields<Record<string, unknown>>(fs.readFileSync(file, "utf8"))?.[field];
    return typeof value === "string" ? value : null;
}

function commandOutput(command: string, args: string[]): string | null {
    try {
        return execFileSync(command, args, {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
        }).trim();
    } catch {
        return null;
    }
}

export function matchingMacPids(listing: string, matches: (program: string) => boolean): string[] {
    return listing.split("\n").flatMap((line) => {
        const [, pid, program] = /^\s*(\d+)\s+(.+)$/.exec(line) ?? [];
        return pid && program && matches(program) ? [pid] : [];
    });
}

function resolveLauncher(launcherPath: string): string {
    const resolved = fs.realpathSync(launcherPath);
    const text = fs.readFileSync(resolved, "utf8");
    const match = text.match(/exec\s+(\S*start\.sh)/);
    const startScript = match?.[1];
    if (startScript) return path.resolve(path.dirname(resolved), startScript);
    if (resolved.endsWith("start.sh")) return resolved;
    throw new Error(`could not resolve a start.sh from ${launcherPath}`);
}

export function findSystemApp(): SystemApp {
    const selected = process.env.CODEX_ENHANCER_SOURCE;
    if (selected) return locateApp(fs.realpathSync(selected));
    if (process.platform === "darwin") return findMacApp();
    if (process.platform !== "linux") throw new Error("unsupported Codex Desktop platform");
    const launcher = ["/usr/bin/codex-desktop", "/opt/codex-desktop/start.sh"].find((file) =>
        fs.existsSync(file),
    );
    if (launcher === undefined) throw new Error("Codex Desktop launcher was not found");
    const startScript = resolveLauncher(launcher);
    return locateApp(fs.realpathSync(path.dirname(startScript)));
}

function findMacApp(): SystemApp {
    const products = ["Codex.app", "ChatGPT.app"];
    const locations = ["/Applications", path.join(homedir(), "Applications")];
    for (const location of locations) {
        for (const product of products) {
            const directory = path.join(location, product);
            if (fs.existsSync(path.join(directory, "Contents", "Resources", "app.asar"))) {
                return locateApp(fs.realpathSync(directory));
            }
        }
    }
    throw new Error("Codex Desktop application was not found in Applications");
}

export function locateApp(appDir: string): SystemApp {
    if (process.platform === "darwin" || appDir.endsWith(".app")) {
        const contents = path.join(appDir, "Contents");
        const name = extractPlist(path.join(contents, "Info.plist"), "CFBundleExecutable").trim();
        if (!name || name !== path.basename(name) || name === "..")
            throw new Error("invalid app bundle executable");
        const binary = path.join(contents, "MacOS", name);
        return {
            appDir,
            startScript: binary,
            binary,
            resourcesDir: path.join(contents, "Resources"),
        };
    }
    return {
        appDir,
        startScript: path.join(appDir, "start.sh"),
        binary: path.join(appDir, "ChatGPT"),
        resourcesDir: path.join(appDir, "resources"),
    };
}

export function readFuses(binaryPath: string): FuseInfo | null {
    return withFileDescriptor(binaryPath, "r", (fd) => {
        const size = fs.fstatSync(fd).size;
        const sentinel = Buffer.from(FUSE_SENTINEL);
        const chunkSize = 1024 * 1024;
        for (let offset = 0; offset < size; offset += chunkSize - sentinel.length) {
            const length = Math.min(chunkSize, size - offset);
            const chunk = Buffer.alloc(length);
            fs.readSync(fd, chunk, 0, length, offset);
            const index = chunk.indexOf(sentinel);
            if (index < 0) continue;
            const slice = Buffer.alloc(64);
            fs.readSync(fd, slice, 0, slice.length, offset + index);
            const version = slice[sentinel.length];
            const count = slice[sentinel.length + 1];
            if (version === undefined || count === undefined) return null;
            const states = slice
                .subarray(sentinel.length + 2, sentinel.length + 2 + count)
                .toString("ascii");
            const pairs: Array<[string, boolean]> = [...states].map((state, fuseIndex) => [
                FUSE_NAMES[fuseIndex] ?? `fuse${fuseIndex}`,
                state === "1",
            ]);
            return { version, states, flags: Object.fromEntries(pairs) };
        }
        return null;
    });
}

export function findStartupArchive(
    appDir: string,
    resourcesDir = locateApp(appDir).resourcesDir,
): StartupArchive {
    const names = listAsarFiles(resourcesDir);
    const matches: StartupArchive[] = [];
    for (const name of names) {
        const archivePath = path.join(resourcesDir, name);
        const main = withArchive(archivePath, (archive) => {
            if (!lookup(archive.header, "package.json")) return;
            const manifest = jsonFields<{ main?: unknown }>(
                readEntry(archive, "package.json").toString("utf8"),
            );
            const main = manifest?.main;
            return typeof main === "string" && lookup(archive.header, main) ? main : undefined;
        });
        if (main !== undefined)
            matches.push({
                archivePath,
                relativeArchive: path.relative(appDir, archivePath),
                main,
            });
    }
    const startup = matches[0];
    if (matches.length !== 1 || startup === undefined) {
        throw new Error(`expected one app archive with a main entry, found ${matches.length}`);
    }
    return startup;
}

export function detect(appDir: string = findSystemApp().appDir): Detection {
    const located = locateApp(appDir);
    if (process.platform === "darwin" || appDir.endsWith(".app")) return detectMac(located);
    const metadataPath = path.join(located.appDir, "resources", "linux-package-metadata.json");
    const owlPath = path.join(located.appDir, "resources", "owl-electron-app.json");
    const versionPath = path.join(located.appDir, "version");
    if (!fs.existsSync(metadataPath) || !fs.existsSync(owlPath) || !fs.existsSync(versionPath)) {
        throw new Error(`Codex metadata is incomplete in ${located.appDir}`);
    }
    const codexVersion = readAppMetadata(metadataPath, "version");
    const runtimeType = readAppMetadata(owlPath, "runtimeName");
    const startup = findStartupArchive(located.appDir, located.resourcesDir);
    if (codexVersion === null) throw new Error(`version is missing in ${metadataPath}`);
    return {
        appDir: located.appDir,
        platform: "linux",
        binary: located.binary,
        codexVersion,
        chromiumVersion: fs.readFileSync(versionPath, "utf8").trim(),
        runtimeType,
        rpm: commandOutput("rpm", ["-q", "codex-desktop"]),
        fuses: readFuses(located.binary),
        archive: startup,
    };
}

function detectMac(located: SystemApp): Detection {
    const archive = findStartupArchive(located.appDir, located.resourcesDir);
    const owl = path.join(located.resourcesDir, "owl-electron-app.json");
    const runtimeType = fs.existsSync(owl) ? readAppMetadata(owl, "runtimeName") : null;
    return {
        appDir: located.appDir,
        platform: "darwin",
        binary: located.binary,
        codexVersion: extractPlist(
            path.join(located.appDir, "Contents", "Info.plist"),
            "CFBundleShortVersionString",
        ).trim(),
        chromiumVersion: "unknown",
        runtimeType: runtimeType ?? "electron",
        rpm: null,
        fuses: readFuses(located.binary),
        archive,
    };
}

export function formatDetection(info: Detection): string {
    const fuseLine = info.fuses
        ? Object.entries(info.fuses.flags)
              .map(([name, enabled]) => `${name}=${enabled ? "on" : "off"}`)
              .join(", ")
        : "not found";
    return [
        `path: ${info.appDir}`,
        `codex version: ${info.codexVersion}`,
        `runtime: ${info.runtimeType}`,
        `chromium: ${info.chromiumVersion}`,
        `package: ${info.rpm ?? "not an rpm"}`,
        `archive: ${info.archive.relativeArchive}`,
        `entry: ${info.archive.main}`,
        `fuses: ${fuseLine}`,
    ].join("\n");
}
