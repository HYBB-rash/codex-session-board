import assert from "node:assert/strict";
import { requireAdmission } from "../../../scripts/compatibility/official.mjs";
import { experiment } from "../../../scripts/compatibility/qualification.mjs";

export function recoveryRoute(input, receipt, current) {
    assert.equal(receipt.status, "pending");
    assert.equal(receipt.releaseReady, false);
    assert.equal(receipt.engineeringReview, input.historical ? "historical-only" : "current");
    const { official, access, lab } = input;
    assert.equal(lab?.verified, true);
    assert.equal(experiment(official, access), lab.action);
    assert.equal(lab.launcherGranted, false);
    const side = input.historical ? "candidate" : "reference";
    if (input.historical) {
        assert.equal(lab.action, "reinstall");
        assert.equal(access.installed.status, "admitted");
    } else {
        assert.equal(lab.action, "upgrade");
        assert.equal(access.installed.status, "launcher-blocked");
        assert.equal(access.candidate.status, "launcher-blocked");
    }
    assert.equal(current.installed.status, "admitted");
    assert.match(current.installed.release, /^[a-f0-9]{64}$/);
    assert.equal(current.installed.release, access.installed.release);
    requireAdmission({ ...official, candidate: official[side] }, current);
    return side;
}
