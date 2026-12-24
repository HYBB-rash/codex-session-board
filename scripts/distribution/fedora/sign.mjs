import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { distributionIssue, distributionText } from "../../../dist/i18n/command/distribution.js";
import { sha256File } from "../../../dist/installer/file-hash.js";
import { fedoraTool } from "./tools.mjs";

export function projectSigner(
    directory = join(homedir(), ".local/share/codex-enhancer/rpm-signing"),
) {
    const info = lstatSync(directory, { throwIfNoEntry: false });
    if (!info) return null;
    if (
        !info.isDirectory() ||
        info.uid !== process.getuid() ||
        info.mode & 0o077 ||
        realpathSync.native(directory) !== directory
    )
        throw distributionIssue("signatureDirectory");
    const file = join(directory, "fingerprint");
    const pin = lstatSync(file);
    if (!pin.isFile() || pin.nlink !== 1 || pin.uid !== info.uid || pin.mode & 0o022)
        throw distributionIssue("fingerprintFile");
    const fingerprint = readFileSync(file, "utf8").trim().toUpperCase();
    if (!/^[A-F0-9]{40}$/.test(fingerprint)) throw distributionIssue("fingerprint");
    return { home: directory, fingerprint };
}

function displayEnvironment() {
    const keys = [
        "DISPLAY",
        "WAYLAND_DISPLAY",
        "XDG_RUNTIME_DIR",
        "XAUTHORITY",
        "DBUS_SESSION_BUS_ADDRESS",
        "GPG_TTY",
    ];
    return Object.fromEntries(
        keys.filter((key) => process.env[key]).map((key) => [key, process.env[key]]),
    );
}

export function signTrial(rpm, work) {
    const signer = projectSigner();
    const { program } = fedoraTool("rpmsign", work);
    const home = signer?.home ?? join(work, "gpg");
    if (!signer) mkdirSync(home, { mode: 0o700 });
    const env = {
        HOME: work,
        GNUPGHOME: home,
        PATH: "/usr/bin:/bin",
        LC_ALL: "C",
        ...(signer && displayEnvironment()),
    };
    const run = (tool, args) => execFileSync(tool, args, { encoding: "utf8", env, stdio: "pipe" });
    const gpg = (...args) => run("gpg", ["--batch", "--no-options", "--homedir", home, ...args]);
    const key = signer ? `${rpm}.asc` : `${rpm}.test-only.asc`;
    try {
        const fingerprint = signer?.fingerprint ?? createKey(gpg);
        const publicKey = gpg("--armor", "--export", `${fingerprint}!`);
        if (!publicKey.startsWith("-----BEGIN PGP PUBLIC KEY BLOCK-----"))
            throw distributionIssue("key");
        writeFileSync(key, publicKey, { flag: "wx" });
        if (signer) console.log(distributionText("signing", { fingerprint }));
        run(program, [
            "--define",
            "_openpgp_sign gpg",
            "--define",
            `_openpgp_sign_id ${fingerprint}!`,
            "--addsign",
            rpm,
        ]);
        const database = ["--dbpath", join(work, "keyring")];
        run("rpmkeys", [...database, "--import", key]);
        const proof = run("rpmkeys", [...database, "--checksig", "--verbose", rpm]);
        if (!proof.includes(`key fingerprint: ${fingerprint.toLowerCase()}: OK`))
            throw distributionIssue("noSignature");
        const reference = { file: basename(key), fingerprint, sha256: sha256File(key) };
        if (signer) return { rpmSigningKey: reference };
        console.log(distributionText("temporary", { fingerprint }));
        return { testKey: reference };
    } finally {
        if (!signer) run("gpgconf", ["--homedir", home, "--kill", "gpg-agent"]);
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
        throw distributionIssue("noFingerprint");
    return fingerprint;
}
