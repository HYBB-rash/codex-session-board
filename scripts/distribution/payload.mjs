import {
    chmodSync,
    constants,
    copyFileSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    realpathSync,
    writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { build } from "esbuild";
import { sha256File } from "../../dist/installer/file-hash.js";
import { listenerDigest } from "../../dist/installer/official/mac-listener.js";
import { desktopAssets, verifyDesktopFiles } from "../../dist/installer/release/desktop.js";
import {
    releaseManifestPath,
    releasePlatforms,
    versionManifest,
} from "../../dist/installer/release/manifest.js";
import { copyRuntime } from "./runtime.mjs";

const entry = "bin/installed.js";
const utf8 = (file) => readFileSync(file, "utf8");
const notices = [
    "vue",
    "@vue/shared",
    "@vue/runtime-core",
    "@vue/runtime-dom",
    "@vue/reactivity",
    "markdown-it",
    "markdown-it/node_modules/entities",
    "argparse",
    "linkify-it",
    "mdurl",
    "punycode.js",
    "uc.micro",
    "@modelcontextprotocol/ext-apps",
    "@modelcontextprotocol/client",
    "@modelcontextprotocol/core",
    "@standard-schema/spec",
    "zod",
];

function thirdPartyLicenses() {
    return notices
        .map((name) => {
            const folder = join("node_modules", name);
            const license =
                name === "uc.micro"
                    ? "LICENSE.txt"
                    : name === "punycode.js"
                      ? "LICENSE-MIT.txt"
                      : "LICENSE";
            const metadata = JSON.parse(utf8(join(folder, "package.json")));
            return [`${metadata.name} ${metadata.version}`, utf8(join(folder, license))].join("\n");
        })
        .join("\n\n");
}

async function runtimeFiles() {
    const { metafile } = await build({
        absWorkingDir: resolve("dist"),
        entryPoints: [entry, "migration/projection.js"],
        platform: "node",
        bundle: true,
        write: false,
        metafile: true,
        outdir: "unused",
    });
    const files = Object.keys(metafile.inputs);
    for (const name of files) {
        if (
            !/^[\w/-]+\.js$/.test(name) ||
            name.startsWith("/") ||
            /(?:^|\/)(?:fixture|node_modules|acceptance|scripts)(?:\/|$)|-fixture\.js$/.test(name)
        )
            throw new Error(`Unexpected launcher dependency: ${name}`);
    }
    return [
        ...files,
        "runtime/preload.js",
        "official/inject.js",
        "extensions/desktop/world.browser.js",
        ...desktopAssets.map((file) => `board-assets/${file}`),
    ];
}

function copyRegular(file, destination) {
    if (!lstatSync(file).isFile() || realpathSync.native(file) !== resolve(file))
        throw new Error(`Refusing linked or non-regular file: ${file}`);
    mkdirSync(dirname(destination), { recursive: true, mode: 0o755 });
    copyFileSync(file, destination, constants.COPYFILE_EXCL);
    chmodSync(destination, 0o644);
}

export async function stageDesktopCode(directory) {
    const dist = join(directory, "dist");
    for (const name of await runtimeFiles()) {
        const target = name === entry ? "bin/codex-enhancer.js" : name;
        copyRegular(resolve("dist", name), join(dist, target));
    }
    return dist;
}

export async function preparePayload(directory, platform, helper) {
    if (!releasePlatforms.includes(platform)) throw new Error("Unsupported installer target");
    const version = JSON.parse(utf8("package.json")).version;
    if (utf8("dist/board-assets/version.txt").trim() !== version)
        throw new Error("Rebuild before packaging");
    if (platform === "macos-arm64" && (!helper || sha256File(helper) !== listenerDigest))
        throw new Error("Build the pinned mac-listener-arm64 on a Mac before packaging");
    mkdirSync(directory);
    const dist = await stageDesktopCode(directory);
    if (platform === "macos-arm64") {
        const tool = join(dist, "installer/official/mac-listener-arm64");
        copyRegular(helper, tool);
        chmodSync(tool, 0o755);
        if (sha256File(tool) !== listenerDigest) throw new Error("macOS helper changed");
    }
    mkdirSync(join(directory, "runtime"));
    mkdirSync(join(directory, "licenses"));
    writeFileSync(join(directory, "licenses", "ThirdParty.txt"), thirdPartyLicenses());
    copyRuntime(directory, platform);
    const manifest = versionManifest(dist, version, platform);
    writeFileSync(releaseManifestPath(directory), `${JSON.stringify(manifest, null, 2)}\n`);
    return verifyDesktopFiles(directory, platform);
}
