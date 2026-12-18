import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
    catalog,
    collect,
    groupPackages,
    requested,
    verifyCatalog,
} from "../../../scripts/compatibility/catalog.mjs";
import { begin } from "../../../scripts/compatibility/evidence.mjs";
import { inLedger, lock } from "../../../scripts/compatibility/lock.mjs";
import { fileHash } from "../../../scripts/compatibility/official.mjs";
import { adapterEdits, decline } from "../../../scripts/compatibility/refusal.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";

const rpm = (version) => ({ version, rpmSha256: sha256(version) });
function setup(t) {
    const root = mkdtempSync(join(tmpdir(), "intents-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const caller = begin(root);
    Object.assign(caller.record, {
        official: { reference: rpm("26.1.1"), candidate: rpm("26.1.10") },
    });
    return caller;
}
function previous(root, version, main = true, patch = {}, delta) {
    const run = begin(root);
    const controller = "d".repeat(40),
        taskId = sha256(version);
    Object.assign(run.record, {
        controller,
        baseline: controller,
        mainAtStart: main ? controller : null,
        historical: false,
        access: {
            candidate: { status: "launcher-blocked" },
            installed: { status: "not-installed" },
        },
        official: { reference: rpm("26.1.1"), candidate: rpm(version) },
        targetFile: join(root, "missing.rpm"),
        taskId,
        repair: {
            files: ["src/extensions/desktop/fedora-profiles.ts"],
            taskId,
            patchSha256: taskId,
        },
        candidate: { path: "fixture", sha256: sha256("archive") },
        ...patch,
    });
    if (delta) writeFileSync(join(run.dir, "repair.patch"), delta);
    run.step("fixture", () => {});
    run.finish("pending");
    return { dir: run.dir, sha256: fileHash(join(run.dir, "report.json")) };
}

test("fresh collection keeps only older pending intentions and rechecks their original bytes and refusals", (t) => {
    const { root, record } = setup(t);
    previous(root, "26.1.2", false);
    previous(root, "26.1.11");
    previous(root, "26.1.10");
    const b = previous(root, "26.1.9");
    record.collection = collect(root, record, {});
    assert.deepEqual(record.collection.proposals, [
        { ...b, kind: "retained", versions: ["26.1.9"] },
    ]);
    assert.throws(() => catalog(root, record), /missing.rpm/);
    decline(b.dir, b.sha256);
    assert.deepEqual(collect(root, record, {}), { files: [], proposals: [], excluded: ["26.1.9"] });
    assert.throws(() => catalog(root, record), /declined/);
});

test("independent proposals are hints, never executable patches, stale passes or implicit trust", (t) => {
    const { root, record } = setup(t);
    const other = setup(t);
    const b = previous(other.root, "26.1.4");
    assert.throws(() => requested({ "from-proposal": [b.dir] }), /SHA256/);
    record.collection = collect(root, record, { "from-proposal": [`${b.sha256}:${b.dir}`] });
    assert.deepEqual(record.collection.proposals, [{ ...b, kind: "explicit" }]);
    assert.throws(() => catalog(root, record), /missing.rpm/);
    writeFileSync(join(b.dir, "repair.patch"), "later edit");
    assert.throws(() => catalog(root, record), /artifact changed/);
});
test("a newly pending registration invalidates an overlapping candidate that omitted it", (t) => {
    const { root, record } = setup(t);
    record.collection = collect(root, record, {});
    Object.assign(record, { ...catalog(root, record), status: "pending" });
    verifyCatalog(root, record);
    previous(root, "26.1.9");
    assert.throws(() => verifyCatalog(root, record), /new pending registration/);
});

test("deduplicate identical bytes, never replace a target or downgrade a physical host", () => {
    const b = { rpm: rpm("26.1.9"), file: "B", origin: "verified-b" };
    const c = { rpm: rpm("26.1.10"), file: "C", origin: "verified-c" };
    const inputs = groupPackages(c.rpm.version, [c, b, b]);
    assert.deepEqual(
        inputs.map((row) => row.file),
        ["B", "C"],
    );
    assert.deepEqual(inputs[0].origins, ["verified-b", "verified-b"]);
    assert.throws(() => groupPackages(b.rpm.version, [c]), /newer/);
    assert.throws(
        () =>
            groupPackages(c.rpm.version, [
                b,
                { ...b, rpm: { ...b.rpm, rpmSha256: sha256("changed") } },
            ]),
        /different RPM/,
    );
});

const bVersion = "26.1.3",
    cVersion = "26.1.6";
function mixed(root, b, next = cVersion, parent = bVersion) {
    return previous(root, next, true, {
        variants: {
            third: {
                file: join(root, "missing-b.rpm"),
                rpm: rpm(bVersion),
                origins: [
                    { ...b, kind: "explicit", taskId: sha256(parent), baseline: "d".repeat(40) },
                ],
                access: { status: "launcher-blocked" },
            },
        },
    });
}

test("retain only non-vetoed registrations from a mixed proposal; never transfer qualification", (t) => {
    const { root, record } = setup(t);
    const b = previous(root, bVersion);
    const c = mixed(root, b);
    decline(b.dir, b.sha256);
    record.collection = collect(root, record, {});
    assert.deepEqual(record.collection.proposals, [
        { ...c, kind: "retained", versions: [cVersion] },
    ]);
    assert.throws(() => catalog(root, record), /missing.rpm/);
    record.collection = collect(root, record, { "from-proposal": [`${c.sha256}:${c.dir}`] });
    assert.throws(() => catalog(root, record), /declined/);
});
test("transitive source veto revokes old combinations and cannot return through auto-retention", (t) => {
    const x = setup(t),
        y = setup(t);
    const b = previous(x.root, bVersion);
    const c = mixed(y.root, b);
    const { root, record } = setup(t);
    const e = mixed(root, c, "26.1.7", cVersion);
    record.collection = collect(root, record, {});
    assert.equal(record.collection.proposals[0].dir, e.dir);
    assert.throws(() => catalog(root, record), /missing.rpm/);
    decline(b.dir, b.sha256);
    assert.throws(() => catalog(root, record), /declined/);
    const next = collect(root, record, {});
    assert.deepEqual(next.proposals[0].versions, ["26.1.7"]);
    assert.deepEqual(next.excluded, [bVersion]);
});

test("a pending mapping-only change creates a regression obligation, not a profile veto", (t) => {
    const { root, record } = setup(t);
    const taskId = sha256(bVersion);
    const b = previous(root, bVersion, true, {
        access: { candidate: { status: "admitted" }, installed: { status: "not-installed" } },
        repair: {
            taskId,
            patchSha256: taskId,
            files: ["src/extensions/desktop/native-modules.ts"],
            method: "codex",
        },
    });
    assert.deepEqual(collect(root, record, {}).proposals, [
        { ...b, kind: "retained", versions: [bVersion] },
    ]);
    assert.deepEqual(decline(b.dir, b.sha256).versions, []);
    assert.equal(collect(root, record, {}).proposals.length, 1);
});

test("a new obligation on the reference needs its own anchor, not just an older source-only window", (t) => {
    const { root, record } = setup(t);
    record.collection = collect(root, record, {});
    Object.assign(record, {
        ...catalog(root, record),
        status: "compatible",
        published: { status: "admitted" },
    });
    verifyCatalog(root, record);
    previous(root, record.official.reference.version);
    assert.throws(() => verifyCatalog(root, record), /new pending registration/);
});

for (const place of ["anchor", "admitted-variant"])
    test(`linked mapping-only RPM remains a regression obligation after passing as ${place}`, (t) => {
        const origin = setup(t),
            { root, record } = setup(t);
        const taskId = sha256(bVersion);
        const access = { status: "admitted" };
        const b = previous(origin.root, bVersion, true, {
            access: { candidate: access, installed: { status: "not-installed" } },
            repair: {
                taskId,
                patchSha256: taskId,
                method: "codex",
                files: ["src/extensions/desktop/native-modules.ts"],
            },
        });
        const row = {
            file: join(origin.root, "missing.rpm"),
            rpm: rpm(bVersion),
            origins: [{ kind: "explicit", ...b, taskId, baseline: "d".repeat(40) }],
        };
        const third =
            place === "anchor"
                ? {
                      anchors: { [bVersion]: row },
                      official: { candidate: rpm(cVersion), reference: rpm(bVersion) },
                  }
                : { variants: { earlier: { ...row, access } } };
        const c = previous(root, cVersion, true, third);
        assert.deepEqual(collect(root, record, {}).proposals, [
            { ...c, kind: "retained", versions: [bVersion, cVersion] },
        ]);
        assert.deepEqual(decline(b.dir, b.sha256).versions, []);
        assert.deepEqual(collect(root, record, {}).proposals[0].versions, [bVersion, cVersion]);
    });

const moduleFile = "src/extensions/desktop/native-modules.ts";
function proposal(version, delta) {
    const taskId = sha256(version);
    return {
        taskId,
        repair: {
            taskId,
            method: "codex",
            files: [moduleFile],
            patchSha256: sha256(delta),
            adapterEdits: adapterEdits(delta),
        },
    };
}

test("an imported mapping veto survives retention, regrouping, and becoming the target again", (t) => {
    const original = setup(t),
        { root, record } = setup(t);
    const change = (start, next) => `diff --git a/${moduleFile} b/${moduleFile}
--- a/${moduleFile}
+++ b/${moduleFile}
@@ -${start} +${start} @@
-old
+${next}
`;
    const delta = change(1, "binding");
    const b = previous(
        original.root,
        bVersion,
        true,
        {
            access: { candidate: { status: "admitted" }, installed: { status: "not-installed" } },
            ...proposal(bVersion, delta),
        },
        delta,
    );
    const c = mixed(root, b);
    record.collection = collect(root, record, {});
    assert.equal(record.collection.proposals[0].dir, c.dir);
    Object.assign(record, proposal("later", delta));
    assert.throws(() => catalog(root, record), /missing.rpm/);
    assert.deepEqual(decline(b.dir, b.sha256).versions, []);
    for (const bytes of [delta, change(7, "binding")]) {
        Object.assign(record, proposal("later", bytes));
        assert.throws(() => catalog(root, record), /declined/);
    }
    Object.assign(record, proposal("later", change(7, "different")));
    assert.throws(() => catalog(root, record), /missing.rpm/);
    assert.deepEqual(collect(root, record, {}).proposals[0].versions, [bVersion, cVersion]);
    record.official.candidate = rpm(bVersion);
    Object.assign(record, proposal("later", delta));
    assert.throws(
        () =>
            verifyCatalog(root, {
                ...record,
                collection: requested({}),
                anchors: {},
                variants: {},
            }),
        /declined/,
    );
});

test("a final review protects linked vetoes until the decision has been recorded", (t) => {
    const source = setup(t);
    const { root, record } = setup(t);
    const b = previous(source.root, bVersion);
    mixed(root, b);
    record.official.candidate = rpm(bVersion);
    record.collection = requested({});
    Object.assign(record, { anchors: {}, variants: {} });
    inLedger(root, (protect) => {
        verifyCatalog(root, record, protect);
        assert.throws(() => lock(source.root)(), /running or incomplete/);
    });
    decline(b.dir, b.sha256);
    assert.throws(
        () => inLedger(root, (protect) => verifyCatalog(root, record, protect)),
        /declined/,
    );
});

for (const origin of ["unchanged", "supplement-only"])
    test(`a pending ${origin} delivery keeps its admitted target and explicitly requested signed versions`, (t) => {
        const { root, record } = setup(t);
        const taskId = sha256(cVersion);
        const access = { status: "admitted" };
        const supplemental = (version, access) => ({
            rpm: rpm(version),
            file: join(root, "missing.rpm"),
            origins: [{ kind: "signed-input" }],
            access,
        });
        const changes =
            origin === "unchanged"
                ? {
                      preparation: { taskId, sourceSha256: sha256("unchanged") },
                      repair: undefined,
                  }
                : {
                      repair: {
                          taskId,
                          method: "verified-profile",
                          files: ["src/extensions/desktop/fedora-profiles.ts"],
                          patchSha256: sha256("configuration"),
                      },
                  };
        const older = "26.1.2";
        const addition = origin === "unchanged" ? access : { status: "launcher-blocked" };
        const active = previous(root, cVersion, true, {
            ...changes,
            access: { candidate: access, installed: { status: "not-installed" } },
            variants: {
                earlier: supplemental(older, access),
                extra: supplemental(bVersion, addition),
            },
        });
        const obligations = () => collect(root, record, {}).proposals[0].versions;
        assert.deepEqual(obligations(), [older, bVersion, cVersion]);
        const revoked = origin === "unchanged" ? [] : [bVersion];
        assert.deepEqual(decline(active.dir, active.sha256).versions, revoked);
        assert.deepEqual(
            obligations(),
            [older, bVersion, cVersion].filter((v) => !revoked.includes(v)),
        );
    });
