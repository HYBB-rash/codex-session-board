import { execFileSync } from "node:child_process";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { sha256File } from "../../dist/installer/file-hash.js";
import {
    releaseManifestName,
    releasePlatform,
    releasePlatforms,
} from "../../dist/installer/release/manifest.js";
import { fedoraPackage } from "./fedora/build.mjs";
import { signTrial } from "./fedora/sign.mjs";
import { macPackage, requireBuilder } from "./macos/package.mjs";
import { preparePayload } from "./payload.mjs";
import { windowsPackage } from "./windows/build.mjs";

const suffix = { "linux-x86_64": "rpm", "macos-arm64": "pkg", "windows-x64": "exe" };

function sourceState() {
    const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: "pipe" }).trim();
    try {
        return {
            commit: git("rev-parse", "--verify", "HEAD"),
            modified: git("status", "--porcelain").length > 0,
        };
    } catch {
        return { commit: null, modified: null };
    }
}

function targets(mode) {
    if (mode === "core") return [];
    const local = releasePlatform();
    if (mode === "local") return [local];
    if (mode !== "all") throw new Error("Use npm run build, build:all or build:core");
    if (local !== "linux-x86_64") throw new Error("Start the combined build from Fedora x86_64");
    requireBuilder(process.env.CODEX_ENHANCER_MAC_BUILDER);
    return releasePlatforms;
}

async function buildOne(platform, version, directory) {
    const work = realpathSync.native(mkdtempSync(join(tmpdir(), "enhancer-trial-")));
    try {
        const file = `codex-enhancer-${version}-${platform}-trial.${suffix[platform]}`;
        const output = join(directory, file);
        const payload = join(work, "payload");
        let testKey;
        console.log(`Preparing ${file}`);
        if (platform === "macos-arm64") {
            const builder =
                process.platform === "darwin"
                    ? undefined
                    : requireBuilder(process.env.CODEX_ENHANCER_MAC_BUILDER);
            await macPackage(work, version, output, builder);
        } else {
            await preparePayload(payload, platform);
            if (platform === "linux-x86_64") {
                fedoraPackage(payload, version, output);
                testKey = signTrial(output, work);
            } else windowsPackage(payload, version, output, work);
        }
        return {
            platform,
            testKey,
            file,
            bytes: statSync(output).size,
            sha256: sha256File(output),
            runtimeManifestSha256: sha256File(join(payload, releaseManifestName)),
        };
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
}

function saveReport(stage, version, source, installers) {
    const report = {
        version,
        source,
        channel: "internal-trial",
        publisherSigned: false,
        releaseReady: false,
        installers,
    };
    writeFileSync(join(stage, "trial.json"), `${JSON.stringify(report, null, 2)}\n`);
    const lines = installers
        .flatMap((entry) => (entry.testKey ? [entry, entry.testKey] : [entry]))
        .map(({ file, sha256 }) => `${sha256}  ${file}\n`);
    lines.push(`${sha256File(join(stage, "trial.json"))}  trial.json\n`);
    writeFileSync(join(stage, "SHA256SUMS"), lines.join(""));
}

export async function assemble(mode) {
    const list = targets(mode);
    if (!list.length) return;
    const source = sourceState();
    const { version } = JSON.parse(readFileSync("package.json", "utf8"));
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Expected version X.Y.Z");
    const directory = resolve("state/installers");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (realpathSync.native(directory) !== directory)
        throw new Error("Refusing a linked installer directory");
    const stage = mkdtempSync(join(directory, ".build-"));
    try {
        const installers = [];
        for (const platform of list) installers.push(await buildOne(platform, version, stage));
        if (JSON.stringify(source) !== JSON.stringify(sourceState()))
            throw new Error("Source changed during packaging");
        saveReport(stage, version, source, installers);
        const destination = join(directory, `${version}-${basename(stage).slice(7)}`);
        renameSync(stage, destination);
        console.log(`内部试装包已生成，尚未通过正式发布验收。\n${destination}`);
        return destination;
    } finally {
        rmSync(stage, { recursive: true, force: true });
    }
}

if (import.meta.main) {
    const args = process.argv.slice(2);
    if (args.length > 1 || (args.length && !["--local", "--all"].includes(args[0])))
        throw new Error("Expected --local or --all");
    await assemble(args[0]?.slice(2) ?? process.env.CODEX_ENHANCER_BUILD ?? "local");
}
