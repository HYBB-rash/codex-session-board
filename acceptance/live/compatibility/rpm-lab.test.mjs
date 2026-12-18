import assert from "node:assert/strict";
import { test } from "node:test";
import { signingFingerprint } from "../../../scripts/compatibility/official.mjs";
import { labReceipt } from "../../../scripts/compatibility/rpm-lab.mjs";
import { transactionArgs, verifyLauncher } from "../../../scripts/compatibility/rpm-namespace.mjs";

test("the only writable host mount of the RPM transaction is its private root", () => {
    const args = transactionArgs("/scratch", "/signed");
    assert(args.includes("--unshare-all") && args.includes("--clearenv"));
    assert.deepEqual(args.slice(args.indexOf("--cap-drop"), args.indexOf("--cap-drop") + 2), [
        "--cap-drop",
        "ALL",
    ]);
    assert.deepEqual(
        args.flatMap((x, i) => (x === "--cap-add" ? [args[i + 1]] : [])),
        ["CAP_SYS_CHROOT"],
    );
    assert.deepEqual(
        args.flatMap((x, i) => (x === "--bind" ? args.slice(i + 1, i + 3) : [])),
        ["/scratch", "/trial"],
    );
    assert(!args.some((x) => x.startsWith("/home/")));
});

const checks = `/input.rpm:
Header OpenPGP V4 RSA/SHA512 signature, key fingerprint: ${signingFingerprint}: OK
Header SHA256 digest: OK
Payload SHA256 digest: OK`;
const official = Object.fromEntries(
    ["reference", "installed", "candidate"].map((kind, i) => {
        const version = `26.1.${i + 1}`;
        return [
            kind,
            {
                version,
                name: `chatgpt-${version}-1.x86_64`,
                signature: "RSA/SHA512, date, Key ID 4a3b4a566c4660e4",
                checks,
                rpmSha256: "f".repeat(64),
                headerSha256: "1".repeat(64),
                payloadSha256: "2".repeat(64),
            },
        ];
    }),
);
const { name, version, signature, headerSha256, payloadSha256 } = official.candidate;
const header = [name, version, "6", "(none)", `${signature}|`, headerSha256, payloadSha256].join(
    "\t",
);
const output = [checks, "verified-rpm", header, ...Array(8).fill(name)].join("\n");
const expected = { version, archiveSha256: "a".repeat(64) };
const inventory = { receipt: { expected, entries: 100 } };
const access = {
    candidate: { status: "launcher-blocked" },
    installed: { status: "not-installed" },
    reference: { status: "admitted", expected: { version: official.reference.version } },
};
const record = { official, access, targetFile: "signed.rpm" };

test("the isolated database must confirm the signed candidate and every owner", () => {
    const result = labReceipt(record, inventory, output);
    assert.equal(result.launcherGranted, false);
    for (const bad of [
        output.slice(0, -1),
        output.replace("Payload", "bad"),
        output.replace(headerSha256, "3".repeat(64)),
        output.replace("verified-rpm", "skipped"),
        `${output}\n${name}`,
        output.replace(name, official.reference.name),
    ])
        assert.throws(() => labReceipt(record, inventory, bad));
    const stale = { status: "admitted", expected: { ...expected, archiveSha256: "b".repeat(64) } };
    assert.throws(() =>
        labReceipt({ ...record, access: { ...access, candidate: stale } }, inventory, output),
    );
});

test("a private RPM is not a launcher grant; a repaired package must really accept it", () => {
    const trial = { ...record, lab: labReceipt(record, inventory, output) };
    const stock = {
        kind: "stock",
        version,
        package: name,
        archive: "resources/app.asar",
        entry: ".vite/build/early-bootstrap.js",
        sha256: expected.archiveSha256,
    };
    const denied = { status: "launcher-blocked", stock };
    verifyLauncher(trial, "before", denied);
    for (const phase of ["after", "installed"]) {
        assert.throws(() => verifyLauncher(trial, phase, denied));
        verifyLauncher(trial, phase, { status: "admitted", stock });
        assert.throws(() =>
            verifyLauncher(trial, phase, {
                status: "admitted",
                stock: { ...stock, sha256: "d".repeat(64) },
            }),
        );
    }
});
