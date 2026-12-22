import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { sha256File } from "../../../dist/installer/file-hash.js";
import { fedoraTool } from "./tools.mjs";

export function signTrial(rpm, work) {
    const { program } = fedoraTool("rpmsign", work);
    const home = join(work, "gpg");
    mkdirSync(home, { mode: 0o700 });
    const env = { HOME: work, GNUPGHOME: home, PATH: "/usr/bin:/bin", LC_ALL: "C" };
    const run = (tool, args) => execFileSync(tool, args, { encoding: "utf8", env, stdio: "pipe" });
    const gpg = (...args) => run("gpg", ["--batch", "--no-options", "--homedir", home, ...args]);
    const key = `${rpm}.test-only.asc`;
    try {
        const fingerprint = createKey(gpg);
        writeFileSync(key, gpg("--armor", "--export", fingerprint), { flag: "wx" });
        run(program, [
            "--define",
            "_openpgp_sign gpg",
            "--define",
            `_openpgp_sign_id ${fingerprint}`,
            "--addsign",
            rpm,
        ]);
        const database = ["--dbpath", join(work, "keyring")];
        run("rpmkeys", [...database, "--import", key]);
        const proof = run("rpmkeys", [...database, "--checksig", "--verbose", rpm]);
        if (!proof.includes(`key fingerprint: ${fingerprint.toLowerCase()}: OK`))
            throw new Error("No verified trial signature");
        console.log(`一次性 RPM 测试签名，仅供隔离虚拟机核验。公钥指纹 ${fingerprint}`);
        return { file: basename(key), fingerprint, sha256: sha256File(key) };
    } finally {
        run("gpgconf", ["--homedir", home, "--kill", "gpg-agent"]);
    }
}

function createKey(gpg) {
    gpg(
        "--pinentry-mode",
        "loopback",
        "--passphrase",
        "",
        "--quick-generate-key",
        "Codex Enhancer disposable trial (VM only) <test-only@example.invalid>",
        "rsa3072",
        "sign",
        "30d",
    );
    const fingerprint = gpg("--with-colons", "--list-keys")
        .split("\n")
        .find((line) => line.startsWith("fpr:"))
        ?.split(":")[9];
    if (!fingerprint || !/^[A-F0-9]{40}$/.test(fingerprint))
        throw new Error("Missing trial fingerprint");
    return fingerprint;
}
