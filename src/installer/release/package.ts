import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { sha256File } from "../asar.js";
import { outputDir, root } from "../paths.js";
import { withTemporaryDirectorySync } from "../system-files.js";
import {
    inPlaceReleaseProtocol,
    type ReleasePlatform,
    releaseManifestPath,
    releasePlatform,
    requireReleaseVersion,
    versionManifest,
} from "./manifest.js";

const acceptanceFiles = [
    "README.md",
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "biome.json",
    "acceptance",
    "src",
    "scripts",
];

function packageAcceptance(directory: string): void {
    const liveAcceptance = path.join(root, "acceptance", "live");
    for (const file of acceptanceFiles) {
        cpSync(path.join(root, file), path.join(directory, file), {
            recursive: true,
            filter: (source) => {
                const name = path.basename(source);
                return (
                    source !== liveAcceptance &&
                    !["node_modules", "__pycache__"].includes(name) &&
                    !name.startsWith(".") &&
                    !lstatSync(source).isSymbolicLink()
                );
            },
        });
    }
}

function packagePlugin(directory: string, version: string): void {
    const manifest = ".codex-plugin/plugin.json";
    const source = path.join(root, manifest);
    if (!existsSync(source)) return;
    const destination = path.join(directory, manifest);
    const metadata = JSON.parse(readFileSync(source, "utf8")) as Record<string, unknown>;
    mkdirSync(path.dirname(destination));
    writeFileSync(destination, `${JSON.stringify({ ...metadata, version }, null, 4)}\n`);
    cpSync(path.join(root, ".mcp.json"), path.join(directory, ".mcp.json"));
}

export function packageRelease(
    version: string,
    output: string,
    platform: ReleasePlatform = releasePlatform(),
): { archive: string; sha256: string } {
    requireReleaseVersion(version);
    const name = `session-board-${version}-${platform}`;
    return withTemporaryDirectorySync(path.join(tmpdir(), "session-board-package-"), (work) => {
        const directory = path.join(work, name);
        mkdirSync(directory);
        cpSync(outputDir, path.join(directory, "dist"), { recursive: true });
        const versionFile = path.join(directory, "dist", "board-assets", "version.txt");
        if (existsSync(versionFile)) writeFileSync(versionFile, `${version}\n`);
        packagePlugin(directory, version);
        packageAcceptance(directory);
        const installGuide = path.join(root, "scripts", "package-install.md");
        if (existsSync(installGuide)) cpSync(installGuide, path.join(directory, "INSTALL.md"));
        const manifest = versionManifest(path.join(directory, "dist"), version, platform);
        if (
            manifest.files.some(({ path }) =>
                /^(?:composer\/|ui\/todo(?:s|-[^/]+)\.|extensions\/(?:todo\/|session-authority\/(?:ports\/todo\.|todo-store\.))|runtime\/(?:board\/todo-composer|composer-access)\.)/.test(
                    path,
                ),
            )
        )
            throw new Error(
                "retired session management files remained in dist; rebuild in a clean directory",
            );
        if (platform === "linux-x86_64") manifest.inPlaceProtocol = inPlaceReleaseProtocol;
        writeFileSync(releaseManifestPath(directory), `${JSON.stringify(manifest, null, 2)}\n`);
        mkdirSync(output, { recursive: true });
        const archive = path.resolve(output, `${name}.tar.gz`);
        execFileSync("tar", ["-czf", archive, "-C", work, name], { stdio: "inherit" });
        const sha256 = sha256File(archive);
        writeFileSync(`${archive}.sha256`, `${sha256}  ${path.basename(archive)}\n`);
        return { archive, sha256 };
    });
}
