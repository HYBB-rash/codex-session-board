import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
    admission,
    packageIdentity,
    parseIdentity,
    requireAdmission,
    verifyAssets,
} from "../../../scripts/compatibility/official.mjs";
import { unknownRpm } from "../../../scripts/compatibility/rpm-namespace.mjs";

test("only the exact legacy RPM refusal or a matching typed rejection identifies a blocked release", () => {
    const version = "26.1.3";
    const old = new Error(`官方 chatgpt RPM ${version} 尚未通过兼容性验证，请从原版入口打开。`);
    const failure = new Error("changed wording");
    const isUnknownRpm = (error, value) => error === failure && value === version;
    assert.equal(unknownRpm({}, old, version), true);
    assert.equal(unknownRpm({}, old, "26.1.2"), false);
    assert.equal(unknownRpm({ isUnknownRpm }, old, version), false);
    assert.equal(unknownRpm({ isUnknownRpm }, failure, "26.1.2"), false);
    assert.equal(unknownRpm({ isUnknownRpm }, failure, version), true);
});

const proof =
    "file.rpm:\nHeader OpenPGP V4 RSA/SHA512 signature, key fingerprint: 3bfa0e4ae8b8cc16a2d9ba684a3b4a566c4660e4: OK\nHeader SHA256 digest: OK\nPayload SHA256 digest: OK";
const line = [
    "chatgpt-26.1.2-1.x86_64",
    "26.1.2",
    "RSA/SHA512, date, Key ID 4a3b4a566c4660e4",
    "a".repeat(64),
    "b".repeat(64),
].join("\t");

test("vendor proof requires package identity, pinned signature, header and payload evidence", () => {
    assert.equal(parseIdentity(line, proof).version, "26.1.2");
    for (const bad of [
        "",
        "other",
        proof.replace("3bfa", "ffff"),
        proof.replace("Payload", "Missing"),
    ])
        assert.throws(() => parseIdentity(line, bad));
    for (const bad of [
        line.replace("chatgpt", "community"),
        line.replace("x86_64", "i686"),
        line.slice(0, -1),
        line.replace("4a3b", "ffff"),
    ])
        assert.throws(() => parseIdentity(bad, proof));
});

test("a vendor-signed target alone cannot authorize a renderer, a different payload, or a downgrade", () => {
    const candidate = parseIdentity(line, proof);
    const vendor = { reference: { version: "26.1.1" }, candidate, installed: candidate };
    const allowed = { status: "admitted", expected: { version: candidate.version } };
    const access = { candidate: allowed, reference: allowed, installed: allowed };
    requireAdmission(vendor, access);
    assert.throws(() => requireAdmission({ ...vendor, reference: candidate }, access));
    assert.throws(() =>
        requireAdmission(
            { ...vendor, installed: { ...candidate, payloadSha256: "changed" } },
            access,
        ),
    );
    for (const role of Object.keys(access))
        assert.throws(
            () => requireAdmission(vendor, { ...access, [role]: { status: "launcher-blocked" } }),
            /launcher-blocked/,
        );
    const unknown = admission(process.cwd(), { version: "99.9999.99999" });
    assert.equal(unknown.status, "launcher-blocked");
    assert.ok(unknown.reason.includes("99.9999.99999"));
});

test("verify actual binaries and archives rather than trusting package names", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "digest-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, "resources"));
    writeFileSync(join(dir, "resources/linux-package-metadata.json"), '{"version":"26.1.2"}');
    writeFileSync(join(dir, "ChatGPT"), "changed");
    assert.throws(
        () => verifyAssets(dir, { version: "26.1.2", binarySha256: "0".repeat(64) }),
        /digest mismatch/,
    );
});

test("RPM 6 stores the same single pinned signature in OPENPGP, never treat a missing RSAHEADER as trust", () => {
    const [name, version, signature, header, payload] = line.split("\t");
    const row = (format, legacy, modern) =>
        [name, version, format, legacy, modern, header, payload].join("\t");
    const modern = `${signature}|`;
    const other = modern.replace("4a3b", "ffff");
    const original = parseIdentity(line, proof);
    for (const entry of [row("4", signature, modern), row("6", "(none)", modern)])
        assert.deepEqual(packageIdentity(entry, proof), original);
    for (const entry of [
        row("4", "(none)", modern),
        row("4", signature, other),
        row("6", signature, modern),
        row("5", "(none)", modern),
        row("6", "(none)", other),
        row("6", "(none)", ""),
        row("6", "(none)", modern + modern),
        row("6", "(none)", signature),
    ])
        assert.throws(() => packageIdentity(entry, proof));
    for (const bad of [
        "",
        proof.replace("3bfa", "ffff"),
        proof.replace("Payload SHA256", "Payload SHA512"),
    ])
        assert.throws(() => packageIdentity(row("6", "(none)", modern), bad));
});

test("a same-version health check requires a signed reference identical to the installed package, not just a version", () => {
    const identity = parseIdentity(line, proof);
    const reference = { ...identity, rpmSha256: "f".repeat(64), checks: proof };
    const access = { status: "admitted", expected: { version: identity.version } };
    const pair = { reference: access, candidate: access, installed: access };
    const verify = (override) =>
        requireAdmission(
            { reference, candidate: identity, installed: identity, ...override },
            pair,
        );
    verify({});
    verify({ candidate: reference });
    for (const field of ["signature", "headerSha256", "payloadSha256", "rpmSha256"])
        assert.throws(() => verify({ candidate: { ...identity, [field]: "d".repeat(64) } }));
    assert.throws(() => verify({ reference: identity }));
    assert.throws(() => verify({ reference: { ...reference, version: "26.1.3" } }));
});
