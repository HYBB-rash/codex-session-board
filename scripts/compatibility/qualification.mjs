import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { json, privateDirectory, publish } from "./evidence.mjs";
import { parseIdentity, requireAdmission, requireIdentical, sameBuild } from "./official.mjs";

function identity(rpm, signed) {
    const { name, version, signature, headerSha256, payloadSha256 } = rpm;
    assert.match(version, /^(?:0|[1-9]\d{0,9})(?:\.(?:0|[1-9]\d{0,9})){2}$/);
    if (signed) {
        assert.equal(typeof rpm.checks, "string", "need a signed target RPM or --discover");
        assert.match(rpm.rpmSha256, /^[a-f0-9]{64}$/);
    }
    return parseIdentity(
        [name, version, signature, headerSha256, payloadSha256].join("\t"),
        rpm.checks,
    );
}

function newer(a, b) {
    return a.version.localeCompare(b.version, "en", { numeric: true }) > 0;
}

export function experiment(official, access) {
    const { reference, candidate, installed } = official;
    const current = identity(installed, false);
    const wanted = identity(candidate, false);
    identity(reference, true);
    assert.equal(access.reference.status, "admitted", "reference: launcher-blocked");
    assert.equal(access.reference.expected.version, reference.version);
    assert(["admitted", "launcher-blocked"].includes(access.candidate.status));
    assert(["admitted", "launcher-blocked", "not-installed"].includes(access.installed.status));
    const local = installed.version === candidate.version;
    if (local) assert.deepEqual(current, wanted, "same version but different RPM");
    const supported =
        access.candidate.status === "admitted" && access.installed.status !== "launcher-blocked";
    if (sameBuild(official) && !supported) {
        requireIdentical(official);
        assert.deepEqual(access.reference, access.candidate);
        return;
    }
    if (sameBuild(official) || (local && supported)) {
        requireAdmission(official, access);
        if (!sameBuild(official) && candidate.rpmSha256 !== undefined) {
            identity(candidate, true);
            return "reinstall";
        }
        return;
    }
    identity(candidate, true);
    assert(newer(candidate, reference), "not a forward update from the reference");
    assert(local || newer(candidate, installed), "would downgrade the installed client");
    return local ? "reinstall" : "upgrade";
}

export function bindInputs(root, official, readOnly = false) {
    const dir = join(root, "rpm-inputs");
    if (!readOnly) privateDirectory(dir);
    function bind(key, value) {
        const path = join(dir, `${key}.json`);
        if (!readOnly && !existsSync(path)) publish(path, value);
        assert.deepEqual(json(path), value, `same version but different RPM: ${key}`);
    }
    for (const rpm of [official.reference, official.installed, official.candidate]) {
        const item = identity(rpm, rpm.rpmSha256 !== undefined);
        bind(item.name, item);
        if (rpm.rpmSha256 !== undefined) bind(`${item.name}.rpm`, { sha256: rpm.rpmSha256 });
    }
}

export function rpmFor(record, side) {
    return record.variants?.[side]?.rpm ?? record.official[side];
}

export function rpcFor(record, side) {
    return record.variants?.[side]?.rpc ?? record.rpc[side];
}

export function expectedBuild(record, side) {
    if (record.variants?.[side]) return record.variants[side].lab.expected;
    if (side === "candidate" && record.lab) return record.lab.expected;
    return record.access[side].expected;
}

export function runtimeRpm({ name, headerSha256, payloadSha256 }) {
    return { name, headerSha256, payloadSha256 };
}
