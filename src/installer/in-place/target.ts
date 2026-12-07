import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import {
    IN_PLACE_APP,
    IN_PLACE_ARCHIVE,
    RPM_41126_ASAR_SHA256,
    RPM_50957_ASAR_SHA256,
    RPM_101703_ASAR_SHA256,
} from "../constants.js";
import { type Detection, detect, findStartupArchive } from "../detect.js";
import { isSha256, sha256File } from "../file-hash.js";
import { hasStartupLoader } from "../todo-native.js";

const compatibleBuilds = [
    {
        version: "26.1111.71704",
        archiveSha256: "20c53634196da5d0a84b7cc5c8113a7370aa4ec0b78fffeb6cda3c03f138301e",
        binarySha256: "48db1e43e1692275688084bd9b13ba68fbd2dde9710ca139a574f39ef6f0c80d",
        backendSha256: "cbb37386e174dbaea5f34a84944270fd7a1850f4451ed74f580a27ea0367d905",
    },
    {
        version: "26.1120.50957",
        archiveSha256: RPM_50957_ASAR_SHA256,
        binarySha256: "a41b4eacb205ff9c765c5e98783f640f6bcb5d4a30fc8dca05a9eedc421a5590",
        backendSha256: "99647b0233fd5fecf3d7047fc76de5e8d24cbdc45ace224ead7b4d0a8cb31baa",
    },
    {
        version: "26.1123.101703",
        archiveSha256: RPM_101703_ASAR_SHA256,
        binarySha256: "a1e532be641485a334ad4ee3acb9d5bd1eb69bd43daa6d6230606e934e094c60",
        backendSha256: "edfbe08f44b68c1bb7278c4e592c13d52dfbb43ab0c3b9a499242c2aa3ecae87",
    },
    {
        version: "26.1201.41126",
        archiveSha256: RPM_41126_ASAR_SHA256,
        binarySha256: "44925651bd1601c7c5afb685c129c6dba093be299bf49f2a36e3e40bc1357963",
        backendSha256: "55186faea7fa2f72898cdf0a2aaaea09361bdc99ae73a60a5188ff9b86eb93ed",
    },
] as const;

function requireCompatibleBuild(version: string) {
    const build = compatibleBuilds.find((candidate) => candidate.version === version);
    if (!build) throw new Error(`Codex ${version} 尚未通过原地安装兼容性验证`);
    return build;
}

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
    const query =
        "%{NEVRA}\\t%{FILEDIGESTALGO}\\n[%{FILENAMES}\\t%{FILEDIGESTS}\\t%{FILEMODES}\\t%{FILEUSERNAME}\\t%{FILEGROUPNAME}\\n]";
    const [header, ...rows] = execFileSync("/usr/bin/rpm", ["-qf", "--qf", query, file], {
        encoding: "utf8",
        env: { PATH: "/usr/bin:/bin", LC_ALL: "C" },
        stdio: ["ignore", "pipe", "pipe"],
    })
        .trim()
        .split("\n");
    const [name, digestAlgorithm] = header?.split("\t") ?? [];
    const [, digest, mode, user, group] =
        rows.map((row) => row.split("\t")).find(([filename]) => filename === file) ?? [];
    if (
        !name?.startsWith("codex-desktop-") ||
        !name.endsWith(".x86_64") ||
        digestAlgorithm !== "8" ||
        !isSha256(digest) ||
        user !== "root" ||
        group !== "root" ||
        !mode ||
        !/^\d+$/.test(mode)
    ) {
        throw new Error(`RPM 没有可核对的系统文件记录：${file}`);
    }
    return { package: name, sha256: digest, mode: Number(mode) & 0o7777 };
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

export function requireCompatibleRpm(app = IN_PLACE_APP): {
    build: Detection;
    package: string;
    archive: FileProof;
} {
    if (process.platform !== "linux" || process.arch !== "x64")
        throw new Error("原地安装目前仅支持已核对的 Fedora x86_64 RPM");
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
        throw new Error(`Codex ${build.codexVersion} 尚未通过原地安装兼容性验证`);
    }
    const archive = fileProof(build.archive.archivePath);
    const owner = rpmFile(build.archive.archivePath);
    const binaryOwner = rpmFile(build.binary);
    const backend = path.join(app, "resources/codex");
    const backendOwner = rpmFile(backend);
    if (
        archive.sha256 !== compatibleBuild.archiveSha256 ||
        binaryOwner.sha256 !== compatibleBuild.binarySha256 ||
        backendOwner.sha256 !== compatibleBuild.backendSha256 ||
        owner.package !== binaryOwner.package ||
        owner.package !== backendOwner.package
    ) {
        throw new Error("Codex RPM 的构建指纹尚未通过原地安装兼容性验证");
    }
    assertRpmFile(build.archive.archivePath, owner, archive.sha256);
    assertRpmFile(build.binary, binaryOwner, sha256File(build.binary));
    assertRpmFile(backend, backendOwner, sha256File(backend));
    return { build, package: owner.package, archive };
}
