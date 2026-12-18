import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { diagnose } from "../../../scripts/compatibility/diagnosis.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";

const roles = [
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

function index(version) {
    const archives = { "app.asar": sha256("app"), "webview.asar": sha256(version) };
    const records = roles.map((role) => ({
        entry: "main.js",
        id: role,
        archive: "webview.asar",
        roles: [role],
        sha256: sha256(version + role),
        exports: ["x"],
        markers: {},
        dependencies: ["modePreference"],
        unresolved: [],
        start: 0,
        end: 1,
        view: { filename: "unused" },
    }));
    return {
        schemaVersion: 1,
        build: {
            version,
            platform: "linux",
            arch: "x64",
            archives,
            sha256: sha256(JSON.stringify(archives)),
        },
        rendererPage: { sha256: sha256("html"), scripts: [{ entry: "main.js" }] },
        assetCoverage: { scannedPackedJavaScript: 10, unpackedJavaScriptUnavailable: [] },
        roleEvidence: Object.fromEntries(roles.map((role) => [role, { candidateCount: 1 }])),
        resources: [
            { kind: "startup", unresolved: [] },
            {
                kind: "rendererEntry",
                entry: "main.js",
                archive: "webview.asar",
                sha256: sha256("main"),
                unresolved: [],
            },
        ],
        records,
    };
}

test("changed markers are diagnostic only, even when the role graph is unique", () => {
    const report = diagnose(index("1.2.3"), index("1.2.4"));
    assert.equal(report.decision, "runtime-verification-required");
    assert(report.counts.changed > 0);
    assert.equal(report.automaticallyEnablesBindings, false);
});

for (const [name, change] of Object.entries({
    same: (x) => {
        x.build.version = "1.2.3";
    },
    empty: (x) => {
        x.records = [];
    },
    unresolved: (x) => x.resources[0].unresolved.push("parser"),
    partial: (x) => x.records.pop(),
    unavailable: (x) => x.assetCoverage.unpackedJavaScriptUnavailable.push("other.js"),
    duplicate: (x) => x.records.push({ ...x.records[3], roles: [] }),
    ambiguous: (x) => {
        x.records.push({ ...x.records[4], id: "competing" });
        x.roleEvidence.modeSelection.candidateCount++;
    },
    stale: (x) => {
        x.referenceBuildSha256 = sha256("other");
    },
}))
    test(`static comparison fails closed: ${name}`, () => {
        const target = index("1.2.4");
        change(target);
        assert.equal(diagnose(index("1.2.3"), target).decision, "blocked");
    });

test("missing, unreadable and empty inputs replace stale static conclusions with blocked", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "compat-static-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const input = join(directory, "index.json"),
        out = join(directory, "result.json");
    for (const content of [
        undefined,
        "bad json",
        JSON.stringify({ schemaVersion: 1, build: { version: "old" }, records: [], resources: [] }),
    ]) {
        if (content) writeFileSync(input, content);
        writeFileSync(out, "stale");
        const processResult = spawnSync(process.execPath, [
            "scripts/compatibility-maintenance.mjs",
            "check",
            "--reference-index",
            input,
            "--candidate-index",
            input,
            "--out",
            out,
        ]);
        assert.equal(processResult.status, 2);
        const result = JSON.parse(readFileSync(out, "utf8"));
        assert.equal(result.decision, "blocked");
        assert.equal(result.automaticallyEnablesBindings, false);
    }
});

test("only the controller can require paired same-build verification; never infer compatibility from duplicate indexes", () => {
    const base = index("1.2.3");
    const same = structuredClone(base);
    same.build.resources = "/another/root";
    assert.equal(diagnose(base, same).decision, "blocked");
    const health = diagnose(base, same, { health: true });
    assert.equal(health.decision, "runtime-verification-required");
    assert.equal(health.automaticallyEnablesBindings, false);
    assert.equal(health.counts.changed, 0);
    same.records[2].exports = ["unexpected"];
    assert.equal(diagnose(base, same, { health: true }).decision, "blocked");
    assert.equal(diagnose(base, index("1.2.4"), { health: true }).decision, "blocked");
});

test("a newer verified release with an unchanged renderer must still run the window contract", () => {
    const original = index("1.2.3");
    const next = structuredClone(original);
    next.build.version = "1.2.4";
    next.build.archives["app.asar"] = sha256("updated backend");
    next.build.sha256 = sha256(JSON.stringify(next.build.archives));
    next.records[3].view.filename = "changed-root";
    const result = diagnose(original, next);
    assert.equal(result.decision, "runtime-verification-required");
    assert.equal(result.automaticallyEnablesBindings, false);
    next.records[3].sha256 = sha256("contradictory evidence");
    assert.equal(diagnose(original, next).decision, "blocked");
});
