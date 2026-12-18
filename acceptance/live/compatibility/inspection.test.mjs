import assert from "node:assert/strict";
import { test } from "node:test";
import { canInspect, summarizeDrift } from "../../../scripts/compatibility/inspection.mjs";
import { requireAdmission } from "../../../scripts/compatibility/official.mjs";

const reference = { version: "26.1.2", rpmSha256: "a".repeat(64) };
const candidate = { version: "26.2.1", rpmSha256: "b".repeat(64) };
const allowed = { status: "admitted", expected: { version: reference.version } };
const blocked = { status: "launcher-blocked" };
const access = { reference: allowed, candidate: blocked, installed: blocked };
const official = { reference, candidate, installed: candidate };

test("signed but unadmitted updates are for offline diagnosis only", () => {
    assert(canInspect(official, access));
    assert.throws(() => requireAdmission(official, access), /launcher-blocked/);
    assert(!canInspect(official, { ...access, reference: blocked }));
    assert(!canInspect(official, { ...access, candidate: allowed }));
    assert(!canInspect({ ...official, reference: candidate }, access));
    assert(!canInspect({ ...official, candidate: reference }, access));
    assert(!canInspect({ ...official, candidate: { ...candidate, version: "26.1.1" } }, access));
});

test("distinguish a moved mode, new registry exports and unchanged preference without approving a binding", () => {
    const before = { id: "a", entry: "old.js", exports: ["t"], sha256: "old" };
    const summary = summarizeDrift({
        reference: { mode: before, commands: before, preference: before },
        candidate: {
            mode: { ...before, id: "b", entry: "new.js", sha256: "moved" },
            commands: { ...before, exports: ["u"], sha256: "changed" },
            preference: before,
        },
    });
    assert.deepEqual(summary, {
        mode: ["id", "entry", "sha256"],
        commands: ["exports", "sha256"],
        preference: [],
    });
});
