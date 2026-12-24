import { lstatSync, realpathSync } from "node:fs";
import * as path from "node:path";
import { releaseIssue } from "../../i18n/command/release.js";
import { sha256File } from "../file-hash.js";
import {
    filesMatch,
    officialRuntime,
    type ReleasePlatform,
    readReleaseManifest,
    releaseManifestPath,
    releasePlatform,
    versionManifest,
} from "./manifest.js";

export const nodeVersion = "24.23.0";
export const nodeDigests: Record<ReleasePlatform, string> = {
    "linux-x86_64": "20cde0b1c49e2e26eb1807a4db216f18b015dd4c94e7a04fcab6b1bbaed35ec7",
    "macos-arm64": "894ae01870116658d6b7e55b0af48100b27f2929cd42a9da3b75be23efa7197e",
    "windows-x64": "1a86b01b32f129527aaf4226c334a8f75a0d318fd021c9f05112f3b8bac08c25",
};

export const desktopAssets = [
    "board-operations.json",
    "board.js",
    "board.svg",
    "index.html",
    "manifest.webmanifest",
    "mcp.html",
    "sw.js",
    "version.txt",
] as const;

function regular(file: string) {
    if (!lstatSync(file).isFile() || realpathSync.native(file) !== file)
        throw releaseIssue("desktopPath");
}

export function verifyDesktopFiles(directory: string, platform = releasePlatform()) {
    const file = releaseManifestPath(directory);
    regular(file);
    const manifest = readReleaseManifest(file);
    if (manifest.platform !== platform) throw releaseIssue("desktopPlatform");
    const actual = versionManifest(path.join(directory, "dist"), manifest.version, platform);
    if (
        manifest.windowProtocol !== actual.windowProtocol ||
        manifest.sessionProtocol !== actual.sessionProtocol ||
        !filesMatch(manifest.files, actual.files)
    )
        throw releaseIssue("desktopManifest");
    const present = new Set(actual.files.map((entry) => entry.path));
    const required = [
        ...officialRuntime.filter((name) => name !== "installer/official/windows-shortcut.js"),
        "bin/window-controller.js",
        ...desktopAssets.map((asset) => `board-assets/${asset}`),
    ];
    if (platform === "macos-arm64") required.push("installer/official/mac-listener-arm64");
    if (required.some((name) => !present.has(name))) throw releaseIssue("desktopIncomplete");
    return manifest;
}

export function verifyPrivateNode(node: string, platform = releasePlatform()) {
    regular(node);
    if (sha256File(node) !== nodeDigests[platform]) throw releaseIssue("runtime");
}
