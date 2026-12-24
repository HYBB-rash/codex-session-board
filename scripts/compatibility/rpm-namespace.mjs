import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { join } from "node:path";

export const env = { PATH: "/usr/bin:/bin", LC_ALL: "C" };
const isolate = [
    ..."--unshare-all --die-with-parent --new-session --clearenv".split(" "),
    ..."--uid 0 --gid 0 --cap-drop ALL".split(" "),
    "--setenv",
    "PATH",
    env.PATH,
    "--setenv",
    "LC_ALL",
    "C",
    ..."--ro-bind /etc /etc --proc /proc --dev /dev".split(" "),
    ...["bin", "lib", "lib64"].flatMap((x) => ["--symlink", `usr/${x}`, `/${x}`]),
    ..."--tmpfs /run --tmpfs /tmp --tmpfs /var --dir /var/tmp".split(" "),
];

export function transactionArgs(root, file) {
    return [
        ...isolate,
        "--cap-add",
        "CAP_SYS_CHROOT",
        "--ro-bind",
        "/usr",
        "/usr",
        "--ro-bind",
        file,
        "/input.rpm",
        "--bind",
        root,
        "/trial",
        "--chdir",
        "/trial",
    ];
}

export function unknownRpm(rpm, error, version) {
    if ("isUnknownRpm" in rpm) return rpm.isUnknownRpm(error, version);
    return error.message === `官方 chatgpt RPM ${version} 尚未通过兼容性验证，请从原版入口打开。`;
}

const inspect = `
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
assert.equal(process.getuid(),0);
assert.equal(readFileSync("/proc/self/uid_map","utf8").trim().split(/\\s+/).join(" "),"0 "+process.argv[1]+" 1");
assert(/^CapEff:\\s+0+$/m.test(readFileSync("/proc/self/status","utf8")));
const { inspectStockArchive, requireCompatibleRpm } = require("/dist/installer/in-place/target.js");
const stock = inspectStockArchive();
assert.equal(stock.kind, "stock", stock.detail);
const build = require("/dist/installer/detect.js").detect("/usr/lib/chatgpt");
assert.equal(build.runtimeType,"owl");
let status = "admitted";
try {
    const proof = requireCompatibleRpm();
    assert.equal(proof.package, stock.package);
    assert.equal(proof.archive.sha256, stock.sha256);
} catch (error) {
    if(!(${unknownRpm})(require("/dist/installer/official-rpm.js"),error,stock.version)) throw error;
    status = "launcher-blocked";
}
console.log(JSON.stringify({status,stock}));
`;

export function launcherReceipt(root, runtime) {
    assert(process.getuid() > 0);
    const args = [
        ...isolate,
        "--dir",
        "/usr",
        "--dir",
        "/usr/lib",
        ...["bin", "lib64", "share", "lib/rpm", "lib/locale"].flatMap((path) => [
            "--ro-bind",
            `/usr/${path}`,
            `/usr/${path}`,
        ]),
        ...["chatgpt", "sysimage/rpm"].flatMap((path) => [
            "--ro-bind",
            join(root, "usr/lib", path),
            `/usr/lib/${path}`,
        ]),
        "--ro-bind",
        join(runtime, "dist"),
        "/dist",
        "--ro-bind",
        realpathSync(process.execPath),
        "/node",
        "--chdir",
        "/",
        "/node",
        "-e",
        inspect,
        String(process.getuid()),
    ];
    return JSON.parse(
        execFileSync("/usr/bin/bwrap", args, {
            env,
            encoding: "utf8",
            timeout: 90000,
            stdio: "pipe",
        }),
    );
}

export function verifyLauncher({ official, access, lab }, phase, receipt) {
    assert.deepEqual(receipt, {
        status: phase === "before" ? access.candidate.status : "admitted",
        stock: {
            kind: "stock",
            package: official.candidate.name,
            version: official.candidate.version,
            archive: "resources/app.asar",
            entry: ".vite/build/early-bootstrap.js",
            sha256: (lab?.expected ?? access.candidate.expected).archiveSha256,
        },
    });
}

const admit = `
const rpm=require("/dist/installer/official-rpm.js");
const version=process.argv[1];
let expected,reason;
try { expected=rpm.requireCompatibleBuild(version); }
catch(error) {
    if(!(${unknownRpm})(rpm,error,version)) throw error;
    reason=error.message;
}
console.log(JSON.stringify(expected ? {status:"admitted",expected} :
    {status:"launcher-blocked",reason}));
`;

export function isolatedAdmission(runtime, version) {
    assert.match(version, /^\d+\.\d+\.\d+$/);
    const output = execFileSync(
        "/usr/bin/bwrap",
        [
            ..."--unshare-all --die-with-parent --new-session --clearenv".split(" "),
            ..."--ro-bind /usr/lib64 /usr/lib64 --symlink usr/lib64 /lib64 --proc /proc --dev /dev".split(
                " ",
            ),
            "--ro-bind",
            join(runtime, "dist"),
            "/dist",
            "--ro-bind",
            realpathSync(process.execPath),
            "/node",
            "--chdir",
            "/",
            "/node",
            "-e",
            admit,
            version,
        ],
        { env, encoding: "utf8", timeout: 10000, stdio: "pipe" },
    );
    const result = JSON.parse(output);
    assert(["admitted", "launcher-blocked"].includes(result.status));
    if (result.status === "admitted") assert.equal(result.expected.version, version);
    return result;
}
