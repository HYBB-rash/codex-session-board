import { lstatSync, readdirSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { isSha256, sha256, sha256File } from "../file-hash.js";

export const releaseManifestName = "release.json";
export const releasePlatforms = ["linux-x86_64", "macos-arm64", "windows-x64"] as const;
export type ReleasePlatform = (typeof releasePlatforms)[number];
export const inPlaceReleaseProtocol = 1;
export const sessionProtocol = 1;
export const windowProtocol = 2;
export const officialRuntime = [
    "bin/codex-enhancer.js",
    "runtime/preload.js",
    "official/inject.js",
    "extensions/desktop/world.browser.js",
    "installer/official/board.js",
    "installer/official/attach.js",
    "installer/official/launch.js",
    "installer/official/control.js",
    "installer/official/document.js",
    "installer/official/connection-owner.js",
    "installer/official/host-integrity.js",
    "installer/official/windows-shortcut.js",
    "installer/official/linux-host.js",
    "installer/official/mac-host.js",
    "installer/official/mac-network.js",
    "installer/official/mac-process.js",
    "installer/official/windows-host.js",
] as const;

export function releaseManifestPath(directory: string): string {
    return path.join(directory, releaseManifestName);
}

interface ReleaseFile {
    path: string;
    sha256: string;
}

export interface ReleaseManifest {
    schema: 1;
    version: string;
    platform: ReleasePlatform;
    inPlaceProtocol?: number;
    sessionProtocol?: number;
    windowProtocol?: number;
    files: ReleaseFile[];
}

export function releasePlatform(platform = process.platform, arch = process.arch): ReleasePlatform {
    if (platform === "linux" && arch === "x64") return "linux-x86_64";
    if (platform === "darwin" && arch === "arm64") return "macos-arm64";
    if (platform === "win32" && arch === "x64") return "windows-x64";
    throw new Error(`unsupported session board platform ${platform}/${arch}`);
}

export function releaseFiles(directory: string, current = directory): ReleaseFile[] {
    const status = lstatSync(current);
    if (status.isDirectory()) {
        return readdirSync(current)
            .sort()
            .flatMap((name) => releaseFiles(directory, path.join(current, name)));
    }
    if (!status.isFile()) throw new Error(`invalid release file ${current}`);
    const relative = path.relative(directory, current);
    return [{ path: relative.split(path.sep).join("/"), sha256: sha256File(current) }];
}

export function filesMatch(expected: ReleaseFile[], actual: ReleaseFile[]): boolean {
    if (expected.length !== actual.length) return false;
    const ordered = (files: ReleaseFile[]) =>
        files.toSorted((left, right) => left.path.localeCompare(right.path));
    const found = ordered(actual);
    return ordered(expected).every(
        ({ path, sha256 }, index) => found[index]?.path === path && found[index].sha256 === sha256,
    );
}

export function requireReleaseVersion(version: unknown): asserts version is string {
    if (typeof version !== "string" || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) {
        throw new Error("invalid release version");
    }
}

export function versionManifest(
    directory: string,
    version: string,
    platform: ReleasePlatform,
): ReleaseManifest {
    requireReleaseVersion(version);
    const manifest: ReleaseManifest = {
        schema: 1,
        version,
        platform,
        sessionProtocol,
        windowProtocol,
        files: releaseFiles(directory),
    };
    requireSessionRuntime(manifest);
    return manifest;
}

export function readReleaseManifest(
    file: string,
    id?: string,
    mismatch = "active release manifest does not match its identity",
): ReleaseManifest {
    const bytes = readFileSync(file);
    if (id !== undefined && sha256(bytes) !== id) throw new Error(mismatch);
    const value: unknown = JSON.parse(bytes.toString("utf8"));
    if (typeof value !== "object" || value === null) throw new Error("invalid release manifest");
    const manifest = value as Partial<ReleaseManifest>;
    requireReleaseVersion(manifest.version);
    if (
        manifest.schema !== 1 ||
        (manifest.sessionProtocol !== undefined && manifest.sessionProtocol !== sessionProtocol) ||
        !releasePlatforms.some((platform) => platform === manifest.platform) ||
        (manifest.inPlaceProtocol !== undefined &&
            (!Number.isSafeInteger(manifest.inPlaceProtocol) || manifest.inPlaceProtocol < 1)) ||
        !Array.isArray(manifest.files) ||
        !manifest.files.every(
            (entry) => entry && typeof entry.path === "string" && isSha256(entry.sha256),
        )
    ) {
        throw new Error("invalid release manifest");
    }
    return manifest as ReleaseManifest;
}

function verifiedContents(
    packageRoot: string,
    target: ReleasePlatform | "in-place" | "linux-official" = releasePlatform(),
    id?: string,
    mismatch?: string,
): ReleaseManifest {
    const manifest = readReleaseManifest(releaseManifestPath(packageRoot), id, mismatch);
    const platform = target === "in-place" || target === "linux-official" ? "linux-x86_64" : target;
    if (manifest.platform !== platform)
        throw new Error(`expected ${platform}, got ${manifest.platform}`);
    const files = releaseFiles(path.join(packageRoot, "dist"));
    if (!filesMatch(manifest.files, files))
        throw new Error("release files differ from their SHA-256 manifest");
    if (target !== "in-place" && manifest.windowProtocol !== windowProtocol)
        throw new Error("发行包的官方窗口协议不兼容，请保留旧版本并使用独立恢复工具。");
    const hasFile = (entry: string) => files.some((file) => file.path === entry);
    const required =
        target === "in-place"
            ? ["bin/codex-enhancer.js", "runtime/main.js", "runtime/preload.js"]
            : officialRuntime;
    for (const entry of required) if (!hasFile(entry)) throw new Error(`release lacks ${entry}`);
    if (
        target !== "in-place" &&
        platform === "linux-x86_64" &&
        (!hasFile("installer/official/linux-command.js") || !hasFile("installer/official-rpm.js"))
    )
        throw new Error("此发行包不支持官方 chatgpt RPM 启动器。");
    if (target === "in-place" && manifest.inPlaceProtocol !== inPlaceReleaseProtocol)
        throw new Error(
            `release ${manifest.version} does not support in-place installation protocol ${inPlaceReleaseProtocol}`,
        );
    return manifest;
}

function requireSessionRuntime(manifest: ReleaseManifest) {
    const retired =
        /^(?:installer\/(?:todo-native|official\/todo\.)|extensions\/(?:session-authority\/(?:ports\/)?)?todo[./-]|composer\/|runtime\/(?:composer-access|board\/(?:todo-composer|composer-access|composer-example))\.|ui\/(?:.*\/)?todo)/i;
    if (
        manifest.sessionProtocol !== sessionProtocol ||
        manifest.files.some((file) => retired.test(file.path))
    )
        throw new Error(
            "a session-only release is required; preserve the old data and upgrade the installer",
        );
}

export function verifyRelease(...args: Parameters<typeof verifiedContents>): ReleaseManifest {
    const manifest = verifiedContents(...args);
    requireSessionRuntime(manifest);
    return manifest;
}

export function needsSessionUpgrade(
    packageRoot: string,
    target: ReleasePlatform | "in-place",
    id?: string,
) {
    const manifest = verifiedContents(packageRoot, target, id);
    if (manifest.sessionProtocol === undefined) return true;
    requireSessionRuntime(manifest);
    return false;
}
