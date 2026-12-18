import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { json, verifyEvidence } from "./evidence.mjs";
import { fileHash, packageProof } from "./official.mjs";
import { bindInputs } from "./qualification.mjs";
import {
    proposedPackages,
    refusals,
    requireDistinctChange,
    requireNotDeclined,
} from "./refusal.mjs";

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

function obligations(report) {
    const rows = proposedPackages(report);
    if (report.access?.candidate?.status === "admitted") {
        const { candidate, reference } = report.official;
        const fallback = reference.version === candidate.version ? report.referenceFile : undefined;
        const file = report.targetFile ?? report.anchors?.[candidate.version]?.file ?? fallback;
        rows.push({ file, rpm: candidate });
    }
    for (const row of [
        ...Object.values(report.variants ?? {}),
        ...Object.values(report.anchors ?? {}),
    ]) {
        if (!row.origins?.length) continue;
        const present = rows.find((entry) => entry.rpm.version === row.rpm.version);
        if (present) sameIdentity(present.rpm, row.rpm);
        else rows.push(row);
    }
    return rows.map((row) => ({
        ...row,
        origins: row.origins ?? report.anchors?.[row.rpm.version]?.origins ?? [],
    }));
}

function linkedReports(protect) {
    const records = new Map();
    return function load({ dir, sha256, kind, versions }, root) {
        assert.match(sha256, /^[a-f0-9]{64}$/);
        assert.equal(resolve(dir), dir);
        assert.equal(basename(dirname(dir)), "runs");
        assert.match(basename(dir), runId);
        const state = dirname(dirname(dir));
        if (kind === "retained") assert.equal(state, root);
        else {
            assert.equal(kind, "explicit");
            assert.equal(versions, undefined);
        }
        protect?.(state);
        const key = `${dir}:${sha256}`;
        if (!records.has(key)) {
            const file = join(dir, "report.json");
            assert.equal(fileHash(file), sha256, "proposal pin mismatch");
            const report = verifyEvidence(dir);
            assert.equal(fileHash(file), sha256);
            assert.equal(report.scope, "fedora-x64-native-modes");
            assert.equal(report.status, "pending");
            assert.equal(report.releaseReady, false);
            records.set(key, report);
        }
        const report = records.get(key);
        if (kind === "retained") assert(eligible(report), "unqualified retained input");
        return report;
    };
}
function lineage(record, protect) {
    const load = linkedReports(protect);
    const decisions = new Map(),
        confirmed = new Map();
    function allowed(link, root, rpm, seen = new Set()) {
        const { dir, versions } = link;
        const { version } = rpm;
        assert(!versions || versions.includes(version));
        const report = load(link, root);
        if (seen.size) {
            assert.equal(link.taskId, report.taskId);
            assert.equal(link.baseline, report.baseline);
        }
        const row = obligations(report).find((item) => item.rpm.version === version);
        assert(row, "missing linked RPM");
        sameIdentity(row.rpm, rpm);
        const key = JSON.stringify([dir, link.sha256, version]);
        if (confirmed.has(key)) return confirmed.get(key);
        assert(!seen.has(key) && seen.size < 64, "cyclic or excessive proposal chain");
        const state = dirname(dirname(dir));
        if (!decisions.has(state)) {
            const ledger = refusals(state);
            requireDistinctChange(state, record, ledger);
            decisions.set(state, ledger.versions);
        }
        const next = new Set(seen).add(key);
        const valid =
            !decisions.get(state).has(version) &&
            row.origins.every(
                (parent) => parent.kind === "signed-input" || allowed(parent, state, rpm, next),
            );
        confirmed.set(key, valid);
        return valid;
    }
    return { load, allowed };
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

function* priorObligations(root, target) {
    const runs = join(root, "runs");
    for (const id of readdirSync(runs)
        .filter((id) => runId.test(id))
        .sort()) {
        const dir = join(runs, id);
        const file = join(dir, "report.json");
        if (!existsSync(file)) continue;
        const report = json(file);
        if (!eligible(report)) continue;
        for (const { rpm, origins } of obligations(report)) {
            if (byVersion(rpm.version, target) > 0) continue;
            const imported = origins.some((o) => o.kind === "explicit");
            if (rpm.version !== target || imported) yield { rpm, imported, dir, file };
        }
    }
}

function sameIdentity(prior, rpm) {
    for (const key of ["name", "version", "headerSha256", "payloadSha256", "signature"])
        assert.equal(prior[key], rpm[key], "conflicting RPM identities");
    if (prior.rpmSha256 && rpm.rpmSha256)
        assert.equal(prior.rpmSha256, rpm.rpmSha256, "conflicting RPM intentions");
}

function retained(root, record, graph = lineage(record)) {
    const target = record.official.candidate.version;
    const known = new Map(),
        links = new Map(),
        excluded = new Set();
    for (const { rpm, imported, dir, file } of priorObligations(root, target)) {
        const { version } = rpm;
        if (excluded.has(version)) continue;
        if (known.has(version)) {
            sameIdentity(known.get(version), rpm);
            if (!imported) continue;
        }
        const link = { kind: "retained", dir, sha256: fileHash(file) };
        if (!graph.allowed(link, root, rpm)) {
            excluded.add(version);
            continue;
        }
        if (version === target) continue;
        known.set(version, rpm);
        if (!links.has(dir)) links.set(dir, { ...link, versions: [] });
        links.get(dir).versions.push(version);
    }
    return included(links, excluded);
}

function included(links, excluded) {
    const proposals = [];
    for (const link of links.values()) {
        link.versions = link.versions.filter((v) => !excluded.has(v)).sort(byVersion);
        if (link.versions.length) proposals.push(link);
    }
    return { proposals, excluded: [...excluded].sort(byVersion) };
}

export function collect(root, record, options) {
    const selected = requested(options);
    if (record.historical) return selected;
    const { proposals, excluded } = retained(root, record);
    selected.proposals.push(...proposals);
    if (excluded.length) selected.excluded = excluded;
    return selected;
}

function inputs(root, record, graph) {
    const { files, proposals } = record.collection;
    const list = files.map((file) => ({ file, origin: { kind: "signed-input" } }));
    for (const link of proposals) {
        const previous = graph.load(link, root);
        if (link.kind === "explicit") requireNotDeclined(dirname(dirname(link.dir)), previous);
        const packages = obligations(previous);
        assert(packages.length, "proposal contains no RPM obligations");
        if (link.versions)
            assert(
                link.versions.length &&
                    link.versions.every((v) => packages.some((item) => item.rpm.version === v)),
            );
        for (const { rpm, file } of packages) {
            if (
                link.kind === "retained" &&
                (byVersion(rpm.version, record.official.candidate.version) >= 0 ||
                    (link.versions && !link.versions.includes(rpm.version)))
            )
                continue;
            assert(
                graph.allowed(link, root, rpm),
                `registration declined in proposal chain: ${rpm.version}`,
            );
            const { baseline, taskId } = previous;
            list.push({
                file,
                pin: rpm.rpmSha256,
                version: rpm.version,
                prior: rpm,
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

function packages(root, record, readOnly, graph) {
    const { official } = record;
    const verified = new Map();
    const observations = inputs(root, record, graph).map(
        ({ file, version, pin, origin, prior }) => {
            if (!file) {
                const reference =
                    official.reference.version === version ? record.referenceFile : null;
                file =
                    reference ??
                    Array.from(verified).find(([, item]) => item.version === version)?.[0];
                assert(file, `missing regression input: supply --include-rpm for ${version}`);
            }
            assert.equal(file, resolve(file));
            if (!verified.has(file)) verified.set(file, packageProof(file));
            const rpm = verified.get(file);
            if (origin.kind !== "signed-input") {
                assert.equal(rpm.version, version);
                if (pin) assert.equal(rpm.rpmSha256, pin, "prior RPM input changed");
                else {
                    assert.equal(rpm.headerSha256, prior.headerSha256);
                    assert.equal(rpm.payloadSha256, prior.payloadSha256);
                }
            }
            return { file, rpm, origin };
        },
    );
    const rows = groupPackages(official.candidate.version, observations);
    for (const row of rows) bindInputs(root, { ...official, candidate: row.rpm }, readOnly);
    return rows;
}

export function catalog(root, record, readOnly = false, graph = lineage(record)) {
    const { reference, candidate } = record.official;
    const versions = new Set([
        ...refusals(root).versions.keys(),
        ...(record.collection.excluded ?? []),
    ]);
    if (record.access?.candidate.status === "launcher-blocked")
        assert(!versions.has(candidate.version), "target registration declined");
    const variants = {};
    const anchors = {};
    for (const row of packages(root, record, readOnly, graph)) {
        const { version } = row.rpm;
        assert(!versions.has(version), `registration declined: ${version}`);
        if ([candidate.version, reference.version].includes(version)) anchors[version] = row;
        else variants[`rpm-${version.replaceAll(".", "-")}`] = row;
    }
    return { anchors, variants };
}

export function verifyCatalog(root, record, protect) {
    const graph = lineage(record, protect);
    const { anchors, variants } = catalog(root, record, true, graph);
    assert.deepEqual(record.anchors, anchors);
    assert.deepEqual(Object.keys(record.variants), Object.keys(variants));
    for (const [side, expected] of Object.entries(variants)) {
        const { file, rpm, origins } = record.variants[side];
        assert.deepEqual({ file, rpm, origins }, expected);
    }
    if (record.historical) return;
    const latest = { files: [], ...retained(root, record, graph) };
    const included = new Map(
        [...Object.values(variants), ...Object.values(anchors)].map((row) => [
            row.rpm.version,
            row.rpm,
        ]),
    );
    for (const version of latest.excluded ?? [])
        assert(
            !included.has(version) && record.official.candidate.version !== version,
            "registration declined after collection",
        );
    for (const { version, prior } of inputs(root, { ...record, collection: latest }, graph)) {
        const measured = included.get(version);
        assert(measured, `new pending registration: ${version}; rerun on the current set`);
        sameIdentity(measured, prior);
    }
}
