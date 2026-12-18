import assert from "node:assert/strict";
import { compareBuildIndexes } from "../composer-build-diff.mjs";
import { sha256 } from "./workspace.mjs";

const digest = /^[0-9a-f]{64}$/;
const required = [
    "startup",
    "rendererEntry",
    "modeCommands",
    "modePreference",
    "modeSelection",
    "taskSidebarScroll",
    "taskSidebarScrollOwner",
    "shellWorkspace",
    "activePage",
    "nativeConversationFocus",
    "conversationIdentity",
    "composer",
];

function unique(rows, description) {
    assert.equal(rows.length, 1, `missing or ambiguous: ${description} (${rows.length})`);
    return rows[0];
}

function coverage(index) {
    assert.equal(index.schemaVersion, 1);
    const { resources, build, assetCoverage, rendererPage, records } = index;
    assert.equal(build.platform, "linux");
    assert.equal(build.arch, "x64");
    assert.match(build.version, /^\d+\.\d+\.\d+$/);
    assert.equal(build.sha256, sha256(JSON.stringify(build.archives)));
    for (const name of ["app.asar", "webview.asar"]) assert.match(build.archives[name], digest);
    assert(Number.isSafeInteger(assetCoverage.scannedPackedJavaScript));
    assert(assetCoverage.scannedPackedJavaScript >= resources.length - 1);
    assert.deepEqual(assetCoverage.unpackedJavaScriptUnavailable, []);
    assert(resources.length > 1 && resources.every((x) => x.unresolved.length === 0));
    assert.match(rendererPage.sha256, digest);
    const renderer = unique(
        resources.filter((r) => r.kind === "rendererEntry"),
        "renderer",
    );
    unique(
        rendererPage.scripts.filter((x) => x.entry === renderer.entry),
        "main script",
    );
    for (const role of required) {
        const found = records.filter((x) => x.roles.includes(role));
        assert(found.length, `missing coverage: ${role}`);
        if (role !== "startup" && role !== "rendererEntry")
            assert.equal(index.roleEvidence[role].candidateCount, found.length);
    }
    return renderer.entry;
}

export function locateModes(index) {
    const renderer = coverage(index);
    const { records } = index;
    const byRole = (role) => records.filter((r) => r.id && r.roles.includes(role));
    const preference = unique(byRole("modePreference"), "mode preference");
    const commands = unique(byRole("modeCommands"), "command registry");
    const mode = unique(
        byRole("modeSelection").filter(
            (r) => r.entry === preference.entry && r.dependencies.includes(preference.id),
        ),
        "mode reading the preference in its own chunk",
    );
    const roles = { mode, commands, preference };
    assert.equal(new Set(Object.values(roles).map((x) => x.id)).size, 3);
    for (const row of Object.values(roles)) {
        unique(
            records.filter((x) => x.id === row.id),
            row.id,
        );
        assert.match(row.id, /^[\w$-]+$/);
        assert.equal(row.archive, "webview.asar");
        assert.match(row.sha256, digest);
        assert(row.end > row.start && row.start >= 0 && row.exports.length);
        assert.deepEqual(row.unresolved, []);
        const resource = unique(
            index.resources.filter((x) => x.entry === row.entry && x.archive === row.archive),
            row.entry,
        );
        assert.match(resource.sha256, digest);
    }
    return { renderer, ...roles };
}

function rendererEvidence({ rendererPage, resources, records }) {
    const inRenderer = (row) => row.archive === "webview.asar";
    return {
        rendererPage,
        resources: resources.filter(inRenderer),
        records: records.filter(inRenderer).map(({ view, ...row }) => row),
    };
}

export function diagnose(reference, candidate, { health = false } = {}) {
    const base = { schemaVersion: 2, automaticallyEnablesBindings: false };
    try {
        const roles = { reference: locateModes(reference), candidate: locateModes(candidate) };
        if (health) {
            const evidence = (index) => ({ ...index, build: { ...index.build, resources: null } });
            assert.deepEqual(
                evidence(reference),
                evidence(candidate),
                "inconsistent health indexes",
            );
        } else {
            assert.notEqual(
                reference.build.version,
                candidate.build.version,
                "same official version",
            );
            if (
                reference.build.archives["webview.asar"] ===
                candidate.build.archives["webview.asar"]
            )
                assert.deepEqual(
                    rendererEvidence(reference),
                    rendererEvidence(candidate),
                    "inconsistent indexes for the same renderer",
                );
        }
        if (candidate.referenceBuildSha256 != null)
            assert.equal(candidate.referenceBuildSha256, reference.build.sha256);
        const report = compareBuildIndexes(reference, candidate);
        const statuses = Object.values(report.capabilities).flatMap(({ buildMatching }) =>
            buildMatching.flatMap(({ comparisons = [] }) =>
                comparisons.map(({ status }) => status),
            ),
        );
        assert(statuses.length);
        const counts = Object.fromEntries(
            ["unchanged", "changed", "ambiguous", "missing"].map((status) => [
                status,
                statuses.filter((item) => item === status).length,
            ]),
        );
        return { ...base, decision: "runtime-verification-required", roles, counts, report };
    } catch (error) {
        return { ...base, decision: "blocked", reason: error.message };
    }
}
