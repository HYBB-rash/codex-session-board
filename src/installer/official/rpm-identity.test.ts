import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { isOfficialRpm, requireCompatibleBuild, rpmIdentity } from "../official-rpm.js";

const name = "chatgpt-26.1.2-1.x86_64";
const signature = "RSA/SHA512, Mon Dec 14 11:06:47 2026, Key ID 4a3b4a566c4660e4";
const headerSha256 = "a".repeat(64),
    payloadSha256 = "b".repeat(64);
function rpm(format: string, legacy: string, modern: string) {
    return [name, format, legacy, modern, headerSha256, payloadSha256].join("\t");
}

test("RPM4 and RPM6 ownership require a single unambiguous signature and both SHA-256 identities", () => {
    const modern = `${signature}|`;
    const old = rpm("4", signature, modern);
    const next = rpm("6", "(none)", modern);
    const expected = { name, signature, headerSha256, payloadSha256 };
    for (const value of [old, next]) assert.deepEqual(rpmIdentity(value), expected);
    for (const bad of [
        "",
        rpm("4", "(none)", modern),
        rpm("6", signature, modern),
        rpm("5", "(none)", modern),
        rpm("4", signature, modern.replace("4a3b", "dead")),
        rpm("6", "(none)", modern + modern),
        rpm("6", "(none)", signature),
        next.replace(headerSha256, "(none)"),
        next.slice(0, -1),
        next.replace("x86_64", "aarch64"),
        next.replace("-1.", "-2."),
        next.replace("4a3b", "ffff"),
        next.replace("SHA512", "SHA1"),
        next.replace(signature, signature.split(" ").at(-1) ?? ""),
        `${next}\n${old}`,
    ])
        assert.equal(rpmIdentity(bad), undefined);
    assert(!isOfficialRpm(name, "4a3b4a566c4660e4"));
    assert.throws(() => requireCompatibleBuild("26.1.2"));
});

test("a reviewed profile accepts only its own RPM header, payload and version, not just a key id", (t) => {
    const profile = {
        version: "26.1.2",
        headerSha256,
        payloadSha256,
        renderer: "/assets/unique.js",
        binarySha256: "1".repeat(64),
        launcherSha256: "2".repeat(64),
        backendSha256: "3".repeat(64),
        archiveSha256: "4".repeat(64),
        rendererSha256: "5".repeat(64),
    };
    const sdk = createRequire(__filename)("../../extensions/desktop/fedora-profiles.js");
    const saved = sdk.fedoraProfiles;
    t.after(() => {
        sdk.fedoraProfiles = saved;
    });
    const record = rpm("6", "(none)", `${signature}|`);
    sdk.fedoraProfiles = [profile];
    assert.equal(requireCompatibleBuild(profile.version).binarySha256, profile.binarySha256);
    assert.equal(rpmIdentity(record)?.name, name);
    assert.equal(rpmIdentity(record.replace(headerSha256, "d".repeat(64))), undefined);
    assert.equal(rpmIdentity(record.replace(payloadSha256, "e".repeat(64))), undefined);
    assert.throws(() => requireCompatibleBuild("26.1.3"));
    const next = {
        ...profile,
        version: "26.1.3",
        headerSha256: "f".repeat(64),
        backendSha256: "6".repeat(64),
    };
    sdk.fedoraProfiles = [profile, next];
    assert.equal(requireCompatibleBuild(next.version).backendSha256, next.backendSha256);
    assert.equal(requireCompatibleBuild(profile.version).backendSha256, profile.backendSha256);
    const newer = record.replace(profile.version, next.version);
    assert.equal(rpmIdentity(newer), undefined);
    assert.equal(
        rpmIdentity(newer.replace(headerSha256, next.headerSha256))?.headerSha256,
        next.headerSha256,
    );
    sdk.fedoraProfiles = [profile, { ...next, rendererSha256: "7".repeat(64) }];
    assert.equal(rpmIdentity(record), undefined);
    assert.throws(() => requireCompatibleBuild(profile.version), { issue: "fedoraRenderer" });
    assert.throws(() => requireCompatibleBuild(next.version), { issue: "fedoraRenderer" });
    sdk.fedoraProfiles = [profile, profile];
    assert.equal(rpmIdentity(record), undefined);
    assert.throws(() => requireCompatibleBuild(profile.version), { issue: "fedoraBuild" });
    sdk.fedoraProfiles = [{ ...profile, version: "26.1212.21740" }];
    assert.throws(() => requireCompatibleBuild("26.1212.21740"), { issue: "fedoraBuild" });
});
