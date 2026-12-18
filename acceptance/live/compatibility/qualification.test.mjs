import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { requireAdmission, signingFingerprint } from "../../../scripts/compatibility/official.mjs";
import { bindInputs, experiment } from "../../../scripts/compatibility/qualification.mjs";
import { requireRuntimeEvidence } from "../../../scripts/compatibility/trial.mjs";

const checks = [
    "verified.rpm:",
    `Header OpenPGP V4 RSA/SHA512 signature, key fingerprint: ${signingFingerprint}: OK`,
    "Header SHA256 digest: OK",
    "Payload SHA256 digest: OK",
].join("\n");
function signed(version) {
    return {
        name: `chatgpt-${version}-1.x86_64`,
        signature: "RSA/SHA512, date, Key ID 4a3b4a566c4660e4",
        version,
        checks,
        headerSha256: "a".repeat(64),
        payloadSha256: "b".repeat(64),
        rpmSha256: "c".repeat(64),
    };
}

const reference = signed("26.1.1");
const installed = signed("26.1.9");
const candidate = signed("26.1.10");
const source = { reference, installed, candidate };
const supported = (rpm) => ({ status: "admitted", expected: { version: rpm.version } });
const refused = { status: "launcher-blocked", reason: "not registered" };
const access = { reference: supported(reference), candidate: refused, installed: refused };

test("only verified upgrades enter a private RPM installation; this never changes launcher admission", () => {
    assert.throws(() => requireAdmission(source, access));
    assert.equal(experiment(source, access), "upgrade");
    assert.equal(experiment({ ...source, installed: candidate }, access), "reinstall");
    assert.throws(() => requireAdmission(source, access));
    const local = { ...source, candidate: installed };
    const known = { ...access, candidate: supported(installed), installed: supported(installed) };
    assert.equal(experiment(local, known), "reinstall");
    const { rpmSha256, checks, ...unpacked } = installed;
    assert.equal(experiment({ ...local, candidate: unpacked }, known), undefined);
    assert.equal(
        experiment(
            { ...local, reference: installed },
            { ...known, reference: supported(installed) },
        ),
        undefined,
    );
    assert.equal(experiment(local, { ...known, installed: refused }), "reinstall");
});

test("lab policy rejects swapped versions, absence of signature proof, downgrade and unknown reference", () => {
    assert.throws(() => experiment(source, { ...access, reference: refused }));
    assert.throws(() => experiment(source, { ...access, candidate: { status: "unverified" } }));
    for (const candidate of [
        signed("26.1.5"),
        signed("26.1.0"),
        signed("26.01.10"),
        signed("26.1.1"),
        { ...source.candidate, checks: undefined },
        { ...source.candidate, rpmSha256: "missing" },
        { ...source.candidate, name: "other" },
        { ...source.candidate, checks: checks.replace("Payload", "none") },
        { ...installed, headerSha256: "d".repeat(64) },
        { ...installed, payloadSha256: "e".repeat(64) },
    ])
        assert.throws(() => experiment({ ...source, candidate }, access));
    assert.throws(() =>
        experiment({ ...source, reference: { ...reference, checks: undefined } }, access),
    );
});

test("a second signed package for the same version cannot inherit a previous observation", (t) => {
    const state = mkdtempSync(join(tmpdir(), "signed-inputs-"));
    t.after(() => rmSync(state, { recursive: true, force: true }));
    bindInputs(state, source);
    bindInputs(state, structuredClone(source));
    for (const key of ["rpmSha256", "headerSha256", "payloadSha256"])
        assert.throws(
            () =>
                bindInputs(state, {
                    ...source,
                    candidate: { ...candidate, [key]: "d".repeat(64) },
                }),
            /different RPM/,
        );
    assert.throws(
        () =>
            bindInputs(state, {
                ...source,
                candidate: { ...reference, rpmSha256: "e".repeat(64) },
            }),
        /different RPM/,
    );
    bindInputs(state, source);
});

test("a refused installation does not prevent an exactly pinned same-build source check", () => {
    const official = { reference: installed, installed, candidate: installed };
    const access = {
        reference: supported(installed),
        candidate: supported(installed),
        installed: refused,
    };
    assert.throws(() => requireAdmission(official, access));
    assert.equal(experiment(official, access), undefined);
    assert.throws(() =>
        experiment({ ...official, candidate: { ...installed, rpmSha256: "f".repeat(64) } }, access),
    );
    assert.throws(() => experiment(official, { ...access, candidate: refused }));
    assert.throws(() => requireAdmission(official, access));
});

test("a selected or published launcher runs only against an independently signed private installation", () => {
    const admitted = supported(installed);
    const basic = { official: source, access: { installed: { status: "not-installed" } } };
    requireRuntimeEvidence(basic);
    for (const external of [{ published: admitted }, { access: { installed: admitted } }]) {
        const record = { ...basic, ...external };
        assert.throws(() => requireRuntimeEvidence(record), /target-rpm/);
        requireRuntimeEvidence({ ...record, targetFile: "signed" });
        requireRuntimeEvidence({ ...record, official: { ...source, candidate: reference } });
    }
});

test("offline recovery binds the old release to the real installed RPM, not the proposed target", async () => {
    const { recoveryRoute } = await import("./recovery-route.mjs");
    const release = "e".repeat(64);
    const receipt = { status: "pending", releaseReady: false, engineeringReview: "current" };
    const local = {
        reference: supported(reference),
        candidate: supported(reference),
        installed: { ...supported(reference), release },
    };
    const input = {
        historical: false,
        official: { ...source, installed: reference },
        access: { ...access, installed: { ...refused, release } },
        lab: { action: "upgrade", verified: true, launcherGranted: false },
    };
    assert.equal(recoveryRoute(input, receipt, local), "reference");
    for (const change of [
        { status: "blocked" },
        { engineeringReview: "development-only" },
        { releaseReady: true },
    ])
        assert.throws(() => recoveryRoute(input, { ...receipt, ...change }, local));
    assert.throws(() => recoveryRoute({ ...input, official: source }, receipt, local));
    assert.throws(() =>
        recoveryRoute(input, receipt, {
            ...local,
            installed: { ...local.installed, release: "0".repeat(64) },
        }),
    );
    const old = {
        ...local,
        candidate: supported(candidate),
        installed: { ...supported(candidate), release },
    };
    const history = {
        ...input,
        historical: true,
        access: old,
        official: { ...source, installed: candidate },
        lab: { ...input.lab, action: "reinstall" },
    };
    assert.throws(() => recoveryRoute(history, receipt, old));
    assert.equal(
        recoveryRoute(history, { ...receipt, engineeringReview: "historical-only" }, old),
        "candidate",
    );
});
