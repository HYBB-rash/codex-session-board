import { execFileSync } from "node:child_process";
import { constants, copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { distributionIssue } from "../../../dist/i18n/command/distribution.js";
import { verifyDesktopFiles, verifyPrivateNode } from "../../../dist/installer/release/desktop.js";

const name = "codex-enhancer-trial";
const input = import.meta.dirname;

function inspect(work, run, payload, version) {
    const rpms = join(work, "RPMS/x86_64");
    const [file, ...others] = readdirSync(rpms);
    if (file !== `${name}-${version}-1.x86_64.rpm` || others.length) throw distributionIssue("rpm");
    const rpm = join(rpms, file);
    if (run("rpm", ["-qp", "--scripts", rpm]).trim()) throw distributionIssue("scriptlet");
    const languages = run("rpm", ["-qp", "--queryformat", "[%{HEADERI18NTABLE}\\n]", rpm])
        .trim()
        .split("\n");
    if (!["C", "zh_CN", "zh_SG"].every((tag) => languages.includes(tag)))
        throw distributionIssue("rpmLanguage");
    mkdirSync(join(work, "check"));
    run("bsdtar", ["-xf", rpm, "-C", "check"]);
    const base = join(work, "check/usr/libexec", name);
    verifyPrivateNode(join(base, "runtime/node"), "linux-x86_64");
    const manifest = verifyDesktopFiles(base, "linux-x86_64");
    if (manifest.version !== version) throw distributionIssue("rpmVersion");
    for (const entry of ["release.json", "dist", "runtime", "licenses"]) {
        run("diff", ["-qr", join(payload, entry), join(base, entry)]);
    }
    run("cmp", [join(input, "launcher"), join(base, "launcher")]);
    run("cmp", [join(input, `${name}.desktop`), `check/usr/share/applications/${name}.desktop`]);
    return rpm;
}

export function fedoraPackage(payload, version, output) {
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw distributionIssue("rpmInvalid");
    const work = mkdtempSync("/tmp/enhancer-rpm-");
    const env = {
        HOME: work,
        PATH: "/usr/bin:/bin",
        LC_ALL: "C.UTF-8",
        INPUT: input,
        PAYLOAD: payload,
    };
    const run = (program, args) =>
        execFileSync(program, args, { cwd: work, env, encoding: "utf8" });
    try {
        run("desktop-file-validate", [join(input, `${name}.desktop`)]);
        run("rpmbuild", [
            "-bb",
            "--quiet",
            "--define",
            `_topdir ${work}`,
            "--define",
            "_buildhost internal.invalid",
            "--define",
            `enhancer_version ${version}`,
            join(input, "trial.spec"),
        ]);
        const rpm = inspect(work, run, payload, version);
        copyFileSync(rpm, output, constants.COPYFILE_EXCL);
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
}
