import { execFileSync } from "node:child_process";
import {
    chmodSync,
    constants,
    copyFileSync,
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { sha256File } from "../../../dist/installer/file-hash.js";
import { listenerTool } from "../../../dist/installer/official/mac-listener.js";
import { releaseManifestName } from "../../../dist/installer/release/manifest.js";
import { preparePayload } from "../payload.mjs";
import { macSources } from "./package.mjs";

function appendTools(root) {
    for (const source of [...macSources, "scripts/distribution/macos/Build.command"]) {
        if (!lstatSync(source).isFile()) throw new Error("Unexpected Mac source");
        const to = join(root, source.endsWith(".command") ? "Build.command" : source);
        mkdirSync(dirname(to), { recursive: true });
        copyFileSync(source, to, constants.COPYFILE_EXCL);
    }
    chmodSync(join(root, "Build.command"), 0o755);
    const sums = [];
    for (const name of readdirSync(root, { recursive: true }).sort()) {
        const info = lstatSync(join(root, name));
        if (info.isDirectory()) continue;
        if (!info.isFile() || !/^[\w./-]+$/.test(name)) throw new Error("Unexpected Mac input");
        sums.push(`${sha256File(join(root, name))}  ${name}\n`);
    }
    writeFileSync(join(root, "CONTENTS.sha256"), sums.join(""));
}

export async function prepareMac(directory, version) {
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Invalid Mac preparation version");
    if (!existsSync(listenerTool))
        throw new Error(
            "Set CODEX_ENHANCER_MAC_LISTENER to a verified Mac build of mac-listener-arm64",
        );
    const name = `codex-enhancer-${version}-macos-arm64-build-input`;
    const work = mkdtempSync(join(directory, ".preparation-"));
    const root = join(work, name);
    const file = `${name}.tar.gz`;
    const archive = join(directory, file);
    try {
        mkdirSync(root);
        const payload = join(root, "payload");
        const manifest = await preparePayload(payload, "macos-arm64", listenerTool);
        if (manifest.version !== version) throw new Error("Mac input version mismatch");
        appendTools(root);
        execFileSync("tar", ["-czf", archive, "-C", work, name]);
        return {
            file,
            sha256: sha256File(archive),
            runtimeManifestSha256: sha256File(join(payload, releaseManifestName)),
        };
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
}
