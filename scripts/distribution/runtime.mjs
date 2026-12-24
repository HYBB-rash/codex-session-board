import { execFileSync } from "node:child_process";
import {
    chmodSync,
    constants,
    copyFileSync,
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    realpathSync,
    rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { distributionIssue } from "../../dist/i18n/command/distribution.js";
import { sha256File } from "../../dist/installer/file-hash.js";
import { nodeVersion, verifyPrivateNode } from "../../dist/installer/release/desktop.js";

const unixLicense = "0d3371e921ea91519c5fb046f169eb2fb3ac3a9cee53d06a7e87604425dc491b";
const archives = {
    "linux-x86_64": [
        "linux-x64",
        "2fc22187ff0f84142061112bb34fa8e1f5161172f0735b8aa98ba45917fa2369",
        unixLicense,
    ],
    "macos-arm64": [
        "darwin-arm64",
        "4826b81554389e505b393282725544a0dbf3604701d6a1f3701810632200c017",
        unixLicense,
    ],
    "windows-x64": [
        "win-x64",
        "7f8cb5585b380e593928948c25f94dedea987f5f5a8d51fbbf3b2a1511cc8772",
        "64baf6633cdbe45fcb8c0cabcb9c278b325b1ff1f828b51481d4e4e2b4c8c7c6",
    ],
};

function verify(file, digest) {
    if (!lstatSync(file).isFile() || sha256File(file) !== digest)
        throw distributionIssue("archive", { file });
}

function archive(name, digest, cache) {
    const file = join(cache, name);
    if (!existsSync(file)) {
        if (process.env.npm_config_offline === "true" || process.env.CODEX_ENHANCER_NODE_CACHE)
            throw distributionIssue("offline", { file });
        mkdirSync(cache, { recursive: true, mode: 0o700 });
        const stage = mkdtempSync(join(cache, "fetch-"));
        try {
            const temporary = join(stage, name);
            const url = `https://nodejs.org/dist/v${nodeVersion}/${name}`;
            execFileSync("curl", [
                "-q",
                "--proto",
                "=https",
                "--fail",
                "--silent",
                "--show-error",
                "--retry",
                "2",
                "--max-time",
                "180",
                "--output",
                temporary,
                url,
            ]);
            verify(temporary, digest);
            copyFileSync(temporary, file, constants.COPYFILE_EXCL);
        } finally {
            rmSync(stage, { recursive: true, force: true });
        }
    }
    verify(file, digest);
    return file;
}

export function copyRuntime(directory, platform) {
    const [target, digest, license] = archives[platform];
    const windows = platform === "windows-x64";
    const base = `node-v${nodeVersion}-${target}`;
    const program = windows ? "node.exe" : "bin/node";
    const name = base + (windows ? ".zip" : ".tar.xz");
    const cache = resolve(process.env.CODEX_ENHANCER_NODE_CACHE ?? "state/installer-cache");
    const work = mkdtempSync(join(tmpdir(), "enhancer-node-"));
    try {
        const runtime = join(directory, "runtime", windows ? "node.exe" : "node");
        const source = join(work, base);
        const local = join(dirname(process.execPath), windows ? "." : "..");
        if (
            process.version === `v${nodeVersion}` &&
            `${process.platform === "win32" ? "win" : process.platform}-${process.arch}` ===
                target &&
            existsSync(join(local, "LICENSE")) &&
            !process.env.CODEX_ENHANCER_NODE_CACHE
        ) {
            verifyPrivateNode(realpathSync.native(process.execPath), platform);
            verify(join(local, "LICENSE"), license);
            copyFileSync(process.execPath, runtime);
            copyFileSync(join(local, "LICENSE"), join(directory, "licenses", "Node.txt"));
        } else {
            const file = archive(name, digest, cache);
            const tar = windows && process.platform !== "win32" ? "bsdtar" : "tar";
            execFileSync(tar, ["-xf", file, "-C", work, `${base}/${program}`, `${base}/LICENSE`]);
            verify(join(source, "LICENSE"), license);
            copyFileSync(join(source, program), runtime);
            copyFileSync(join(source, "LICENSE"), join(directory, "licenses", "Node.txt"));
        }
        chmodSync(runtime, 0o755);
        verifyPrivateNode(realpathSync.native(runtime), platform);
        verify(join(directory, "licenses", "Node.txt"), license);
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
}
