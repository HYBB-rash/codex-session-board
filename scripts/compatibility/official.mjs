import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { isolatedAdmission } from "./rpm-namespace.mjs";
import { regular } from "./workspace.mjs";

const key = "3bfa0e4ae8b8cc16a2d9ba684a3b4a566c4660e4";
export const signingFingerprint = key.toUpperCase();
export const rpmQuery =
    "%{NEVRA}\t%{VERSION}\t%{RPMFORMAT}\t%{RSAHEADER:pgpsig}\t[%{OPENPGP:pgpsig}|]\t%{SHA256HEADER}\t%{PAYLOADSHA256}\n";
const sha = /^[a-f0-9]{64}$/;

function run(file, ...args) {
    return execFileSync(`/usr/bin/${file}`, args, {
        env: { PATH: "/usr/bin:/bin", LC_ALL: "C" },
        encoding: "utf8",
        timeout: 120_000,
        stdio: ["ignore", "pipe", "pipe"],
    }).trim();
}

export function fileHash(path) {
    regular(path);
    const hash = run("sha256sum", "--", path).slice(0, 64);
    assert.match(hash, sha);
    return hash;
}

export function parseIdentity(line, proof) {
    const [name, version, signature, headerSha256, payloadSha256, ...unexpected] = line.split("\t");
    assert.equal(unexpected.length, 0);
    assert.match(version, /^\d+\.\d+\.\d+$/);
    assert.equal(name, `chatgpt-${version}-1.x86_64`);
    assert.match(signature, /^RSA\/SHA512, [^\n]+Key ID 4a3b4a566c4660e4$/i);
    assert.match(headerSha256, sha);
    assert.match(payloadSha256, sha);
    if (proof !== undefined) {
        const lines = proof
            .split("\n")
            .slice(1)
            .map((x) => x.trim().toLowerCase());
        assert(
            lines.some(
                (x) => x.startsWith("header openpgp ") && x.endsWith(`key fingerprint: ${key}: ok`),
            ),
            "unverified RPM signing key",
        );
        assert(
            lines.includes("header sha256 digest: ok") &&
                lines.includes("payload sha256 digest: ok"),
            "RPM digest verification failed",
        );
    }
    return { name, version, signature, headerSha256, payloadSha256 };
}

export function packageIdentity(line, proof) {
    const [name, version, format, legacy, signatures, ...digests] = line.split("\t");
    assert(["4", "6"].includes(format), "unsupported RPM format");
    const [signature, end, ...other] = signatures.split("|");
    assert(signature && end === "" && !other.length, "expected one OpenPGP signature");
    assert.equal(legacy, format === "4" ? signature : "(none)", "unexpected RPM header signature");
    return parseIdentity([name, version, signature, ...digests].join("\t"), proof);
}

function packageProof(path) {
    const rpmSha256 = fileHash(path);
    const checks = run("rpmkeys", "--checksig", "-v", path);
    const identity = packageIdentity(run("rpm", "-qp", "--qf", rpmQuery, path), checks);
    assert.equal(fileHash(path), rpmSha256);
    return { ...identity, rpmSha256, checks };
}

function installedProof() {
    assert.equal(run("rpm", "-V", "--noscripts", "chatgpt"), "");
    return packageIdentity(run("rpm", "-q", "--qf", rpmQuery, "chatgpt"));
}

function launcher(dir) {
    return createRequire(join(dir, "dist", "installer", "official-rpm.js"));
}

export function admission(runtime, candidate) {
    const { requireCompatibleBuild } = launcher(runtime)("./official-rpm.js");
    assert.equal(typeof requireCompatibleBuild, "function");
    try {
        const expected = requireCompatibleBuild(candidate.version);
        return { status: "admitted", expected };
    } catch (error) {
        if (
            error.message !==
            `官方 chatgpt RPM ${candidate.version} 尚未通过兼容性验证，请从原版入口打开。`
        )
            throw error;
        return { status: "launcher-blocked", reason: error.message };
    }
}

function selection(runtime) {
    const load = launcher(runtime);
    const { linuxOfficialRoot } = load("./official/linux-install.js");
    const releases = join(linuxOfficialRoot, "state", "releases");
    const pointer = load("./release/store.js").releasePointer(releases);
    if (!pointer) return;
    const selected = join(releases, pointer.current);
    const { version } = load("./release/manifest.js").verifyRelease(
        selected,
        "linux-official",
        pointer.current,
    );
    return { selected, version, release: pointer.current };
}

function selectedLauncher(runtime, candidate) {
    const installation = selection(runtime);
    if (!installation) return { status: "not-installed" };
    const { selected, ...identity } = installation;
    return { ...identity, ...isolatedAdmission(selected, candidate.version) };
}

export function selectedRuntime(runtime, { access, host, lab }) {
    const installation = selection(runtime);
    assert(installation && access.installed.status === "admitted");
    const { selected, version, release } = installation;
    assert.equal(release, access.installed.release, "selected installation changed");
    assert.equal(version, access.installed.version);
    if (!lab) assert.equal(launcher(selected)("./official/linux-host.js").linuxBuild(), host);
    return selected;
}

function inspectAssets(app, requested, expected) {
    const { version } = JSON.parse(
        readFileSync(join(app, "resources/linux-package-metadata.json")),
    );
    assert.equal(version, requested);
    const observed = { version };
    const files = {
        binarySha256: "ChatGPT",
        launcherSha256: "codex-launcher",
        backendSha256: "resources/codex",
        archiveSha256: "resources/app.asar",
        rendererSha256: "resources/webview.asar",
    };
    for (const [field, name] of Object.entries(files)) {
        observed[field] = fileHash(join(app, name));
        if (expected) {
            assert.match(expected[field], sha);
            assert.equal(observed[field], expected[field], `official digest mismatch: ${name}`);
        }
    }
    return observed;
}

export function observedAssets(app, version) {
    return inspectAssets(app, version);
}

export function verifyAssets(app, expected) {
    inspectAssets(app, expected.version, expected);
}

export function vendor(referenceFile, targetFile) {
    assert(process.platform === "linux" && process.arch === "x64" && process.getuid() > 0);
    assert(/^ID=fedora$/m.test(readFileSync("/etc/os-release", "utf8")));
    const installed = installedProof();
    const reference = packageProof(referenceFile);
    const candidate = targetFile ? packageProof(targetFile) : installed;
    return { reference, candidate, installed };
}

export function launchers(runtime, { reference, candidate }) {
    return {
        reference: admission(runtime, reference),
        candidate: admission(runtime, candidate),
        installed: selectedLauncher(runtime, candidate),
    };
}

export function sameBuild({ reference, candidate }) {
    return reference.version === candidate.version;
}

export function requireIdentical({ reference, candidate, installed }) {
    assert.match(reference.rpmSha256, sha);
    requireSignedReference(reference);
    for (const field of ["name", "version", "headerSha256", "payloadSha256", "signature"])
        for (const source of [candidate, installed])
            assert.equal(
                reference[field],
                source[field],
                `same version but different RPM: ${field}`,
            );
    if (candidate.rpmSha256 !== undefined)
        assert.equal(
            reference.rpmSha256,
            candidate.rpmSha256,
            "same version with different package bytes",
        );
}

function requireSignedReference(reference) {
    const { name, version, signature, headerSha256, payloadSha256, checks } = reference;
    assert.equal(typeof checks, "string");
    parseIdentity([name, version, signature, headerSha256, payloadSha256].join("\t"), checks);
}

export function requireAdmission(vendor, launchers) {
    for (const kind of ["reference", "candidate", "installed"]) {
        const { status, reason } = launchers[kind];
        if (kind === "installed" && status === "not-installed") continue;
        assert.equal(status, "admitted", `${kind}: launcher-blocked: ${reason}`);
    }
    if (launchers.installed.status === "admitted")
        assert.deepEqual(launchers.installed.expected, launchers.candidate.expected);
    for (const field of ["name", "headerSha256", "payloadSha256"])
        assert.equal(
            vendor.candidate[field],
            vendor.installed[field],
            "target is not the installed official RPM",
        );
    if (sameBuild(vendor)) {
        assert.deepEqual(launchers.reference.expected, launchers.candidate.expected);
        return requireIdentical(vendor);
    }
    assert(
        vendor.candidate.version.localeCompare(vendor.reference.version, "en", { numeric: true }) >
            0,
        "expected a newer official build",
    );
}

export function extractPackage(file, scratch, identity) {
    const rpm = join(scratch, "reference.rpm");
    copyFileSync(file, rpm);
    assert.equal(fileHash(rpm), identity.rpmSha256);
    const output = join(scratch, "rpm");
    mkdirSync(output);
    run(
        "bash",
        "-o",
        "pipefail",
        "-c",
        '/usr/bin/rpm2cpio "$1" | /usr/bin/bsdtar --no-same-owner -xf - -C "$2" ./usr/lib/chatgpt',
        "extract-rpm",
        rpm,
        output,
    );
    return join(output, "usr/lib/chatgpt");
}

export function extract(referenceFile, scratch, reference) {
    return {
        reference: extractPackage(referenceFile, scratch, reference),
        candidate: "/usr/lib/chatgpt",
    };
}

export function verifyBuilds(runtime, apps, access) {
    for (const side of ["reference", "candidate"]) verifyAssets(apps[side], access[side].expected);
    return hostBuild(runtime, access.candidate.expected.version);
}

export function hostBuild(runtime, version) {
    const identity = launcher(runtime)("./official/linux-host.js").linuxBuild();
    assert.equal(identity.split(":")[0], `chatgpt-${version}-1.x86_64`);
    return identity;
}
