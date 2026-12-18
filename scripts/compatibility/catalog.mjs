import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { json, verifyEvidence } from "./evidence.mjs";
import { fileHash, packageProof } from "./official.mjs";
import { bindInputs } from "./qualification.mjs";
import { proposedPackages, refusals, requireNotDeclined } from "./refusal.mjs";

const byVersion = (a, b) => a.localeCompare(b, "en", { numeric: true });
const runId = /^\d+-[a-zA-Z0-9]+$/;

function parseProposal(input) {
    const match = /^([a-f0-9]{64}):(.+)$/.exec(input);
    assert(match, "--from-proposal requires SHA256:RUN_DIRECTORY");
    return { kind: "explicit", sha256: match[1], dir: resolve(match[2]) };
}

export function requested(options) {
    return {
        files: [...new Set((options["include-rpm"] ?? []).map((file) => resolve(file)))].sort(),
        proposals: (options["from-proposal"] ?? []).map(parseProposal),
    };
}

function proposal({ dir, sha256, kind }, root) {
    assert.match(sha256, /^[a-f0-9]{64}$/);
    assert.equal(resolve(dir), dir);
    assert.equal(basename(dirname(dir)), "runs");
    assert.match(basename(dir), runId);
    const state = dirname(dirname(dir));
    if (kind === "retained") assert.equal(state, root);
    else assert.equal(kind, "explicit");
    const file = join(dir, "report.json");
    assert.equal(fileHash(file), sha256, "proposal pin mismatch");
    const report = verifyEvidence(dir);
    assert.equal(fileHash(file), sha256);
    assert.equal(report.scope, "fedora-x64-native-modes");
    assert.equal(report.status, "pending");
    assert.equal(report.releaseReady, false);
    requireNotDeclined(state, report);
    return report;
}

function eligible(report) {
    return (
        report.schemaVersion === 4 &&
        report.status === "pending" &&
        !report.historical &&
        report.baseline === report.controller &&
        report.mainAtStart === report.controller &&
        report.decision?.reviewEligible === true
    );
}

function retained(root, target, veto) {
    const runs = join(root, "runs");
    const known = new Map();
    for (const id of readdirSync(runs).sort().reverse()) {
        if (!runId.test(id)) continue;
        const dir = join(runs, id);
        const file = join(dir, "report.json");
        if (!existsSync(file)) continue;
        const report = json(file);
        if (!eligible(report)) continue;
        for (const { rpm } of proposedPackages(report)) {
            if (
                byVersion(rpm.version, target) >= 0 ||
                veto.has(rpm.version) ||
                known.has(rpm.version)
            )
                continue;
            known.set(rpm.version, { kind: "retained", dir, sha256: fileHash(file) });
        }
    }
    return [...new Map([...known.values()].map((row) => [row.dir, row])).values()];
}

export function collect(root, record, options) {
    const selected = requested(options);
    const target = record.official.candidate.version;
    const veto = refusals(root).versions;
    const previous = record.historical ? [] : retained(root, target, veto);
    return { ...selected, proposals: [...selected.proposals, ...previous] };
}

function inputs(root, record) {
    const { files, proposals } = record.collection;
    const list = files.map((file) => ({ file, origin: { kind: "signed-input" } }));
    for (const link of proposals) {
        const previous = proposal(link, root);
        const packages = proposedPackages(previous);
        assert(packages.length, "proposal contains no RPM registrations");
        for (const { rpm, file } of packages) {
            if (
                link.kind === "retained" &&
                byVersion(rpm.version, record.official.candidate.version) >= 0
            )
                continue;
            const { baseline, taskId } = previous;
            list.push({
                file,
                pin: rpm.rpmSha256,
                version: rpm.version,
                origin: { ...link, baseline, taskId },
            });
        }
    }
    return list;
}

export function groupPackages(target, items) {
    const grouped = new Map();
    for (const { file, rpm, origin } of items) {
        assert(byVersion(rpm.version, target) <= 0, "additional RPM newer than maintenance target");
        const row = grouped.get(rpm.version);
        if (row) {
            assert.equal(rpm.rpmSha256, row.rpm.rpmSha256, "same version but different RPM");
            row.origins.push(origin);
        } else grouped.set(rpm.version, { file, rpm, origins: [origin] });
    }
    return [...grouped.values()].sort((a, b) => byVersion(a.rpm.version, b.rpm.version));
}

function packages(root, record, readOnly) {
    const { official } = record;
    const verified = new Map();
    const observations = inputs(root, record).map(({ file, version, pin, origin }) => {
        assert.equal(file, resolve(file));
        if (!verified.has(file)) verified.set(file, packageProof(file));
        const rpm = verified.get(file);
        if (origin.kind !== "signed-input") {
            assert.equal(rpm.version, version);
            assert.equal(rpm.rpmSha256, pin, "prior RPM input changed");
        }
        return { file, rpm, origin };
    });
    const rows = groupPackages(official.candidate.version, observations);
    for (const row of rows) bindInputs(root, { ...official, candidate: row.rpm }, readOnly);
    return rows;
}

export function catalog(root, record, readOnly = false) {
    const { reference, candidate } = record.official;
    const versions = refusals(root).versions;
    const variants = {};
    const anchors = {};
    for (const row of packages(root, record, readOnly)) {
        const { version } = row.rpm;
        assert(!versions.has(version), `registration declined: ${version}`);
        if ([candidate.version, reference.version].includes(version)) anchors[version] = row;
        else variants[`rpm-${version.replaceAll(".", "-")}`] = row;
    }
    return { anchors, variants };
}

export function verifyCatalog(root, record) {
    const { anchors, variants } = catalog(root, record, true);
    assert.deepEqual(record.anchors, anchors);
    assert.deepEqual(Object.keys(record.variants), Object.keys(variants));
    for (const [side, expected] of Object.entries(variants)) {
        const { file, rpm, origins } = record.variants[side];
        assert.deepEqual({ file, rpm, origins }, expected);
    }
    if (record.status !== "pending" || record.historical) return;
    const latest = collect(root, record, {});
    for (const { version } of inputs(root, { ...record, collection: latest })) {
        const included = [
            record.official.reference,
            ...Object.values(variants).map((row) => row.rpm),
        ];
        assert(
            included.some((rpm) => rpm.version === version),
            `new pending registration: ${version}; rerun on the current set`,
        );
    }
}
