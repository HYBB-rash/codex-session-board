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

function portfolio(source, published) {
    const subject = observation("pass", "pass", "pass");
    const admission = (state) => ({ status: state === "launcher-blocked" ? state : "admitted" });
    subject.variants = { earlier: { access: admission(source) } };
    subject.windows["before-earlier"] = {
        status: source === "launcher-blocked" ? "menu-regression" : source,
    };
    subject.distribution = { earlier: admission(published) };
    if (published !== "launcher-blocked")
        subject.windows["published-earlier"] = { status: published };
    return subject;
}
for (const [source, released, result, issue] of [
    ["pass", "pass", "compatible", "not-required"],
    ["pass", "launcher-blocked", "prepare", "required"],
    ["pass", "mode-regression", "prepare", "required"],
    ["launcher-blocked", "pass", "limited", "not-required"],
    ["launcher-blocked", "launcher-blocked", "repair", "required"],
]) {
    test(`target C passes but the decision also covers B (source ${source}, released ${released})`, () => {
        const row = portfolio(source, released);
        assert.equal(plan(row), result);
        const outcome = ["repair", "prepare"].includes(result) ? "pending" : result;
        const proof = decision(row, outcome);
        assert.equal(proof.publication, issue);
        assert.equal(proof.published, "supported");
        assert.equal(proof.localUpdate, "not-required");
        if (result === "limited") assert.equal(proof.maintenance, "inspect-source");
        delete row.distribution;
        assert.throws(() => plan(row), /supplemental publication/);
    });
}
test("an explicitly requested reference also needs published proof; no invented results", () => {
    const row = observation("pass", "pass", "pass");
    row.official = { reference: { version: "26.1.1" }, candidate: { version: "26.1.2" } };
    row.anchors = { "26.1.1": {} };
    row.windows["before-reference"] = { status: "pass" };
    assert.throws(() => plan(row), /supplemental publication/);
    row.distribution = { reference: { status: "admitted" } };
    assert.throws(() => plan(row), /supplemental publication/);
    row.windows["published-reference"] = { status: "pass" };
    assert.equal(plan(row), "compatible");
    row.distribution.unrequested = { status: "launcher-blocked" };
    assert.throws(() => plan(row), /supplemental publication/);
});
test("a delivery must include the installed intermediate build, not just verify its launcher", () => {
    const row = observation("pass", "launcher-blocked", "launcher-blocked");
    row.official = {
        installed: { version: "26.1.2" },
        reference: { version: "26.1.1" },
        candidate: { version: "26.1.3" },
    };
    row.collection = { files: [], proposals: [] };
    assert.throws(() => plan(row), /--include-rpm/);
    row.variants = {
        intermediate: { rpm: row.official.installed, access: { status: "admitted" } },
    };
    row.distribution = { intermediate: { status: "launcher-blocked" } };
    row.windows["before-intermediate"] = { status: "pass" };
    assert.equal(plan(row), "prepare");
});

test("an English pass with a missing or failed Chinese catalog run is not proof of support", () => {
    const record = portfolio("pass", "pass");
    record.localePolicy = "english-and-isolated-zh-catalog-v1";
    for (const [name, window] of Object.entries(record.windows))
        record.windows[name.replace("-", "-zh-")] = structuredClone(window);
    assert.equal(plan(record), "compatible");
    for (const [name, key] of [
        ["before-zh-candidate", "source"],
        ["selected-zh-candidate", "selected"],
        ["published-zh-candidate", "published"],
        ["before-zh-earlier"],
        ["published-zh-earlier"],
    ]) {
        for (const missing of [true, false]) {
            const copy = structuredClone(record);
            if (missing) delete copy.windows[name];
            else copy.windows[name].status = "menu-regression";
            assert.throws(() => plan(copy));
            if (key) assert.equal(decision(copy, "blocked")[key], "unknown");
        }
    }
});
