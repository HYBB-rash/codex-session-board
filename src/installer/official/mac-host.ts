import { existsSync, lstatSync, readlinkSync, readSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { join } from "node:path";
import { locateApp } from "../detect.js";
import { sha256File } from "../file-hash.js";
import { bundlePlist, extractPlist } from "../mac/plist.js";
import { verifyMacSignature } from "../mac/signing.js";
import { withFileDescriptor } from "../system-files.js";
import { buildVerifier } from "./host-integrity.js";
import type { OfficialLaunch } from "./launch.js";
import { macCreated, macHasDesktop } from "./mac-process.js";
import { rejectedBuild } from "./proof.js";

const verify = buildVerifier();
const arm64 = 0x0100000c;
const candidates = [
    {
        version: "26.1209.41427",
        code: "188b01c171d52d96a17b52921a8c208b680f1fb6",
        archive: "5263f5ab0f2f08a8648e47b3b80adeada62d7718b75d894d4cca9b9044e5e86e",
        renderer: "a2f3c118a012a47870f97351c6d2375cdceff0c477a45e439a3bca4814cb11e1",
    },
    {
        version: "26.1212.21740",
        code: "78591d3955d9d131ca26909fa5d01d141abe3fc4",
        archive: "51a569e4bc9be31730acab40f443b1898481d5dce136a3897176fe953a738773",
        renderer: "1e1290b835735baed2759f63a8c9deaacf1d25755ce2c1a8babe89abecec3917",
    },
] as const;

export const macVersions = candidates.map(({ version }) => version);

export function matchesMacBuild(version: string, code: string, archive: string, renderer: string) {
    return candidates.some(
        (candidate) =>
            version === candidate.version &&
            code === candidate.code &&
            archive === candidate.archive &&
            renderer === candidate.renderer,
    );
}

export function macArm64(header: Buffer): boolean {
    if (header.length < 32) return false;
    if (header.readUInt32LE() === 0xfeedfacf) return header.readUInt32LE(4) === arm64;
    const magic = header.readUInt32BE();
    if (magic !== 0xcafebabe && magic !== 0xcafebabf) return false;
    const count = header.readUInt32BE(4);
    const size = magic === 0xcafebabe ? 20 : 32;
    if (8 + size * count > header.length) return false;
    for (let index = 0; index < count; index++)
        if (header.readUInt32BE(8 + index * size) === arm64) return true;
    return false;
}

function applicationDirs() {
    return ["/Applications", join(userInfo().homedir, "Applications")].flatMap((dir) => [
        join(dir, "Codex.app"),
        join(dir, "ChatGPT.app"),
    ]);
}

export function macDataDir() {
    return join(userInfo().homedir, "Library", "Application Support", "Codex");
}

function macBuild(appDir: string, binary: string) {
    if (
        process.platform !== "darwin" ||
        process.arch !== "arm64" ||
        !process.getuid?.() ||
        !applicationDirs().includes(appDir)
    )
        throw new Error("请在 Apple Silicon 上以普通用户运行官方 Codex。");
    const plist = bundlePlist(appDir);
    const seal = join(appDir, "Contents/_CodeSignature/CodeResources");
    const archive = join(appDir, "Contents/Resources/app.asar");
    const renderer = join(appDir, "Contents/Resources/webview.asar");
    return verify([binary, plist, seal, archive, renderer], () => {
        const version = extractPlist(plist, "CFBundleShortVersionString").trim();
        const native = withFileDescriptor(binary, "r", (fd) => {
            const header = Buffer.alloc(4096);
            return macArm64(header.subarray(0, readSync(fd, header)));
        });
        if (
            !candidates.some((candidate) => version === candidate.version) ||
            !native ||
            locateApp(appDir).binary !== binary ||
            !matchesMacBuild(
                version,
                verifyMacSignature(appDir, true),
                sha256File(archive),
                sha256File(renderer),
            )
        ) {
            const label = /^[0-9.]{1,30}$/.test(version) ? version : "";
            throw rejectedBuild(
                label,
                `此 macOS 构建 ${label} 未通过完整性或兼容性检查，请从官方图标启动。`,
            );
        }
        return version;
    });
}

export function locateMac() {
    const [appDir, ...others] = applicationDirs().filter((dir) => {
        const plist = bundlePlist(dir);
        return (
            existsSync(plist) &&
            extractPlist(plist, "CFBundleIdentifier").trim() === "com.openai.codex"
        );
    });
    if (!appDir || others.length)
        throw new Error("未找到唯一的官方 Codex 应用，请核对 Applications 目录。");
    const { binary } = locateApp(appDir);
    return { appDir, binary, dataDir: macDataDir(), build: macBuild(appDir, binary) };
}

export function macProfileOwned(dataDir: string, pid: number) {
    const lock = join(dataDir, "SingletonLock");
    const stamp = lstatSync(lock, { bigint: true, throwIfNoEntry: false });
    const uid = process.getuid?.();
    if (!uid || !stamp?.isSymbolicLink() || stamp.uid !== BigInt(uid) || stamp.nlink !== 1n)
        return false;
    if (readlinkSync(lock) !== `${hostname()}-${pid}`) return false;
    const after = lstatSync(lock, { bigint: true, throwIfNoEntry: false });
    return stamp.dev === after?.dev && stamp.ino === after.ino && stamp.ctimeNs === after.ctimeNs;
}

export function ownsMacLaunch(launch: OfficialLaunch) {
    return Boolean(
        launch.created &&
            launch.build &&
            launch.dataDir === macDataDir() &&
            macProfileOwned(launch.dataDir, launch.pid) &&
            launch.build === macBuild(launch.appDir, launch.binary) &&
            macCreated(launch.pid, launch.binary) === launch.created &&
            !macHasDesktop(launch.pid),
    );
}
