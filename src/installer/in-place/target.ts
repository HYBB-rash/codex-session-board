import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { IN_PLACE_APP, IN_PLACE_ARCHIVE } from "../constants.js";
import { type Detection, detect, findStartupArchive } from "../detect.js";
import { isSha256, sha256File } from "../file-hash.js";
import {
    officialLauncher,
    officialPackage,
    requireCompatibleBuild,
    rpmIdentity,
    rpmIdentityQuery,
} from "../official-rpm.js";
import { hasStartupLoader } from "../startup-archive.js";

interface RpmFile {
    package: string;
    sha256: string;
    mode: number;
}

export type InstalledArchive =
    | { kind: "missing" }
    | { kind: "unknown"; detail: string }
    | {
          kind: "stock";
          package: string;
          version: string;
          archive: string;
          entry: string;
          sha256: string;
      };

export function assertSystemPath(item: string, directory: boolean): fs.Stats {
    let inspected = item;
    let expectedDirectory = directory;
    for (;;) {
        const info = fs.lstatSync(inspected);
        if (
            (expectedDirectory ? !info.isDirectory() : !info.isFile()) ||
            info.uid !== 0 ||
            (info.mode & 0o022) !== 0 ||
            (!expectedDirectory && info.nlink !== 1)
        ) {
            throw new Error(`系统路径的所有者、权限或文件类型异常：${inspected}`);
        }
        const parent = path.dirname(inspected);
        if (parent === inspected) break;
        inspected = parent;
        expectedDirectory = true;
    }
    return fs.lstatSync(item);
}

function rpmFile(file: string): RpmFile {
    const query = `%{FILEDIGESTALGO}\t${rpmIdentityQuery}\n[%{FILENAMES}\t%{FILEDIGESTS}\t%{FILEMODES}\t%{FILEUSERNAME}\t%{FILEGROUPNAME}\n]`;
    const [header, ...rows] = execFileSync("/usr/bin/rpm", ["-qf", "--qf", query, file], {
        encoding: "utf8",
        env: { PATH: "/usr/bin:/bin", LC_ALL: "C" },
        stdio: ["ignore", "pipe", "pipe"],
    })
        .trim()
        .split("\n");
    const [digestAlgorithm, ...fields] = header?.split("\t") ?? [];
    const identity = rpmIdentity(fields.join("\t"));
    const entries = rows.map((row) => row.split("\t"));
    const matches = entries.filter(([filename]) => filename === file);
    const [, digest, mode, user, group] = matches[0] ?? [];
    if (
        !identity ||
        matches.length !== 1 ||
        entries.some((row) => row.length !== 5) ||
        digestAlgorithm !== "8" ||
        !isSha256(digest) ||
        user !== "root" ||
        group !== "root" ||
        !mode ||
        !/^\d+$/.test(mode)
    ) {
        throw new Error(`RPM 没有可核对的系统文件记录：${file}`);
    }
    return { package: identity.name, sha256: digest, mode: Number(mode) & 0o7777 };
}

export function fileProof(file: string) {
    const info = fs.lstatSync(file, { bigint: true });
    if (!info.isFile() || info.nlink !== 1n) throw new Error(`预期为独立的常规文件：${file}`);
    const attributes = execFileSync(
        "/usr/bin/getfattr",
        ["-h", "-d", "-m", "-", "-e", "hex", "--", file],
        {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
            env: { PATH: "/usr/bin:/bin", LC_ALL: "C" },
        },
    )
        .split("\n")
        .filter((line) => line.includes("=") && !line.startsWith("#"))
        .sort()
        .join("\n");
    return {
        sha256: sha256File(file),
        mode: Number(info.mode & 0o7777n),
        uid: Number(info.uid),
        gid: Number(info.gid),
        mtimeNs: info.mtimeNs.toString(),
        attributes,
    };
}

export type FileProof = ReturnType<typeof fileProof>;
const fileProofFields = ["sha256", "mode", "uid", "gid", "mtimeNs", "attributes"] as const;

export function sameFileProof(left: FileProof, right: FileProof): boolean {
    return fileProofFields.every((field) => left[field] === right[field]);
}

function assertRpmFile(file: string, rpm: RpmFile, sha256: string): void {
    const info = assertSystemPath(file, false);
    if (sha256 !== rpm.sha256 || info.gid !== 0 || (info.mode & 0o7777) !== rpm.mode)
        throw new Error(`文件与 RPM 记录不同：${file}`);
}

export function assertCompatibleExecutables(binary: string, version: string): void {
    const compatibleBuild = requireCompatibleBuild(version);
    const backend = path.join(path.dirname(binary), "resources/codex");
    assertSystemPath(binary, false);
    assertSystemPath(backend, false);
    if (sha256File(binary) !== compatibleBuild.binarySha256)
        throw new Error("Codex 可执行文件与经过验收的构建不同");
    if (sha256File(backend) !== compatibleBuild.backendSha256)
        throw new Error("Codex App Server 与经过验收的构建不同");
}

export function readInPlaceBuildVersion(): string {
    const metadata = path.join(IN_PLACE_APP, "resources/linux-package-metadata.json");
    assertSystemPath(metadata, false);
    const { version } = JSON.parse(fs.readFileSync(metadata, "utf8")) as { version?: unknown };
    if (typeof version !== "string" || !/^[\w.-]+$/.test(version))
        throw new Error("无法读取 Codex 的当前构建版本");
    return version;
}

export function assertOriginalRpmRecorded(
    file: string,
    recordedPackage: string,
    original: FileProof,
): void {
    const rpm = rpmFile(file);
    if (
        rpm.package !== recordedPackage ||
        rpm.sha256 !== original.sha256 ||
        rpm.mode !== original.mode
    )
        throw new Error("RPM 已换包但旧补丁仍在，已保留恢复材料");
}

export function inspectStockArchive(app = IN_PLACE_APP): InstalledArchive {
    if (!fs.existsSync(app)) return { kind: "missing" };
    try {
        assertSystemPath(path.join(app, "resources"), true);
        const archive = findStartupArchive(app);
        assertSystemPath(archive.archivePath, false);
        const rpm = rpmFile(archive.archivePath);
        const sha256 = sha256File(archive.archivePath);
        assertRpmFile(archive.archivePath, rpm, sha256);
        if (hasStartupLoader(archive.archivePath, archive.main))
            throw new Error("RPM 启动入口仍包含看板 Loader");
        const build = detect(app);
        return {
            kind: "stock",
            package: rpm.package,
            version: build.codexVersion,
            archive: archive.relativeArchive,
            entry: archive.main,
            sha256,
        };
    } catch (error) {
        return { kind: "unknown", detail: error instanceof Error ? error.message : String(error) };
    }
}

export function requireCompatibleRpm(): {
    build: Detection;
    package: string;
    archive: FileProof;
} {
    const app = IN_PLACE_APP;
    if (process.platform !== "linux" || process.arch !== "x64")
        throw new Error("仅支持已核对的官方 chatgpt x86_64 RPM");
    assertSystemPath(path.join(app, "resources"), true);
    assertSystemPath(path.join(app, IN_PLACE_ARCHIVE), false);
    assertSystemPath(path.join(app, "ChatGPT"), false);
    const build = detect(app);
    const compatibleBuild = requireCompatibleBuild(build.codexVersion);
    if (
        build.runtimeType !== "owl" ||
        build.archive.main !== ".vite/build/early-bootstrap.js" ||
        build.archive.relativeArchive !== IN_PLACE_ARCHIVE
    ) {
        throw new Error(`Codex ${build.codexVersion} 尚未通过官方 RPM 兼容性验证`);
    }
    const archive = fileProof(build.archive.archivePath);
    const owner = rpmFile(build.archive.archivePath);
    if (
        owner.package !== officialPackage(build.codexVersion) ||
        archive.sha256 !== compatibleBuild.archiveSha256
    )
        throw new Error("Codex RPM 的构建指纹尚未通过兼容性验证");
    assertRpmFile(build.archive.archivePath, owner, archive.sha256);
    assertRpmComponents(build.binary, owner.package, compatibleBuild);
    return { build, package: owner.package, archive };
}

function assertRpmComponents(
    binary: string,
    owner: string,
    compatibleBuild: ReturnType<typeof requireCompatibleBuild>,
) {
    const app = path.dirname(binary);
    const files = [
        [binary, compatibleBuild.binarySha256],
        [path.join(app, "resources/codex"), compatibleBuild.backendSha256],
        [path.join(app, "resources/webview.asar"), compatibleBuild.rendererSha256],
        [officialLauncher, compatibleBuild.launcherSha256],
    ] as const;
    for (const [file, expected] of files) {
        assertSystemPath(file, false);
        const record = rpmFile(file);
        if (record.package !== owner || record.sha256 !== expected)
            throw new Error(`文件与官方 RPM 构建不同：${file}`);
        assertRpmFile(file, record, sha256File(file));
    }
}

export function assertRpmUpgrade(
    archive: string,
    installation: { package: string; version: string; entry: string; original: FileProof },
) {
    const { version, original, entry } = installation;
    const compatible = requireCompatibleBuild(version);
    if (
        version !== readInPlaceBuildVersion() ||
        original.sha256 !== compatible.archiveSha256 ||
        entry !== ".vite/build/early-bootstrap.js"
    )
        throw new Error("Codex 构建与原地安装记录不同");
    assertOriginalRpmRecorded(archive, installation.package, original);
    assertRpmComponents(path.join(IN_PLACE_APP, "ChatGPT"), installation.package, compatible);
}
