import assert from "node:assert/strict";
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
