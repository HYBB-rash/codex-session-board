import assert from "node:assert/strict";
import { test } from "node:test";
import { applicability } from "../../../scripts/compatibility/audit.mjs";

const current = { pinned: true, sourceMatches: true, installationMatches: true };

test("pinned source on a new RPM cannot clear a deployment whose launcher refuses it", () => {
    const record = {
        historical: false,
        status: "compatible",
        access: { candidate: { status: "admitted" }, installed: { status: "launcher-blocked" } },
        selection: { entryVersion: "1.2.14-local", entry: "a".repeat(64) },
        windows: { "before-candidate": { status: "pass" } },
    };
    const audit = applicability(record, current);
    assert.equal(audit.appliesToCurrentProduct, false);
    assert.equal(audit.engineeringReview, "unavailable");
});

import { decision, exitCode, plan } from "../../../scripts/compatibility/decision.mts";

const cases = [
    ["pass", "pass", "pass", "compatible", "not-required", "not-required"],
    ["pass", "pass", "launcher-blocked", "upgrade", "required", "not-required"],
    ["pass", "pass", "menu-regression", "upgrade", "required", "not-required"],
    ["pass", "launcher-blocked", "launcher-blocked", "prepare", "required", "required"],
    ["pass", "menu-regression", "pass", "prepare", "not-required", "required"],
    ["menu-regression", "launcher-blocked", "launcher-blocked", "repair", "required", "required"],
    ["launcher-blocked", "pass", "launcher-blocked", "upgrade", "required", "not-required"],
    ["menu-regression", "pass", "pass", "limited", "not-required", "not-required"],
    ["pass", null, "launcher-blocked", "limited", "required", "unknown"],
    ["pass", null, "pass", "limited", "not-required", "unknown"],
    ["pass", null, "not-installed", "limited", "not-installed", "unknown"],
    ["pass", "pass", "not-installed", "limited", "not-installed", "not-required"],
    ["launcher-blocked", null, "not-installed", "repair", "not-installed", "unknown"],
];

function observation(source, published, selected) {
    const admission = (state) => ({
        status: ["launcher-blocked", "not-installed"].includes(state) ? state : "admitted",
    });
    return {
        historical: false,
        controller: "a".repeat(40),
        mainAtStart: "a".repeat(40),
        access: { candidate: admission(source), installed: admission(selected) },
        published: published ? admission(published) : undefined,
        selection: selected === "not-installed" ? {} : { entry: "a" },
        steps: ["rpm-verification", "build-digests", "desktop-handoff"].map((name) => ({
            name,
            status: "pass",
        })),
        windows: {
            "before-candidate": { status: source },
            "selected-candidate": { status: selected },
            "published-candidate": { status: published },
        },
    };
}
for (const [source, published, installed, outcome, localUpdate, publication] of cases)
    test(`source ${source}, release ${published}, installed ${installed}: ${outcome}`, () => {
        const record = observation(source, published, installed);
        assert.equal(plan(record), outcome);
        const status = ["repair", "prepare"].includes(outcome) ? "pending" : outcome;
        const proof = decision(record, status);
        assert.equal(proof.localUpdate, localUpdate);
        assert.equal(proof.publication, publication);
        assert.equal(proof.reviewEligible, status === "pending");
        assert.equal(
            exitCode(status, proof.reviewEligible),
            ["compatible", "pending"].includes(status) ? 0 : 3,
        );
        const audit = applicability({ ...record, status, decision: proof }, current);
        assert.equal(audit.appliesToCurrentProduct, status === "compatible");
        assert.equal(audit.engineeringReview === "not-required", status === "compatible");
    });

test("historical, incomplete and stale observations never imply universal compatibility", () => {
    const record = observation("pass", "pass", "pass");
    assert.equal(plan({ ...record, historical: true }), "limited");
    for (const key of Object.keys(record.windows)) {
        const incomplete = structuredClone(record);
        delete incomplete.windows[key];
        assert.throws(() => plan(incomplete));
    }
    assert.throws(() => plan({ ...record, steps: [] }));
    assert.equal(plan({ ...record, selection: {} }), "limited");
    assert.equal(decision(record, "blocked").reviewEligible, false);
    assert.equal(exitCode("blocked", false), 2);
    assert.equal(exitCode("pending", false), 3);
});

test("development-only work never grants a current approval or release verdict", () => {
    const record = {
        ...observation("pass", "pass", "pass"),
        controller: "1".repeat(40),
        mainAtStart: "2".repeat(40),
    };
    assert.equal(plan(record), "limited");
    const pending = { ...record, status: "pending" };
    assert.equal(applicability(pending, current).engineeringReview, "development-only");
    assert.equal(decision(record, "pending").reviewEligible, false);
});

test("missing main never implies current and contradictory results cannot recommend the same bits", () => {
    const record = observation("pass", "pass", "pass");
    record.mainAtStart = null;
    assert.equal(plan(record), "limited");
    assert.equal(decision(record, "pending").reviewEligible, false);
    assert.equal(
        applicability({ ...record, status: "pending" }, current).engineeringReview,
        "development-only",
    );
    record.access.installed.release = record.published.release = "f".repeat(64);
    for (const side of ["selected-candidate", "published-candidate"]) {
        const broken = structuredClone(record);
        broken.windows[side].status = "menu-regression";
        assert.throws(() => plan(broken), /contradictory windows/);
    }
    record.published.status = "launcher-blocked";
    assert.throws(() => plan(record), /contradictory launcher/);
    const same = observation("menu-regression", "pass", "pass");
    same.official = { reference: { version: "1.2.3" }, candidate: { version: "1.2.3" } };
    same.windows["before-reference"] = { status: "pass" };
    assert.throws(() => plan(same), /inconsistent same-build/);
});

test("adding earlier support is not permission to regress the current reference or an approved build", () => {
    const row = observation("pass", null, "pass");
    row.official = { reference: { version: "26.3.7" }, candidate: { version: "26.3.7" } };
    const access = { status: "launcher-blocked" };
    row.windows["before-reference"] = { status: "pass" };
    row.variants = { "rpm-26-3-6": { access } };
    assert.throws(() => plan(row), /supplemental/);
    const status = { status: "menu-regression" };
    row.windows["before-rpm-26-3-6"] = status;
    assert.equal(plan(row), "repair");
    status.status = "mode-regression";
    assert.throws(() => plan(row), /supplemental/);
    access.status = "admitted";
    assert.throws(() => plan(row), /approved baseline/);
    status.status = "pass";
    assert.equal(plan(row), "limited");
    row.windows["before-candidate"].status = "menu-regression";
    assert.throws(() => plan(row), /same-build/);
});
