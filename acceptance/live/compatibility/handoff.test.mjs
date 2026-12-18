import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmHandoff, verifyHandoff } from "../../../scripts/compatibility/handoff.mjs";

function execution(release, modules) {
    return {
        result: Object.entries(modules).map(([module, functionName]) => ({
            url: `file:///isolated/codex-enhancer/official/state/releases/${release}/dist/${module}.js`,
            functions: [{ functionName, ranges: [{ count: 1 }] }],
        })),
    };
}

test("the real desktop handler must reach the selected start and stop at the consent boundary", () => {
    const entry = "a".repeat(64),
        current = "b".repeat(64);
    const desktop = execution(entry, {
        "installer/official/linux-command": "runLinuxDesktopEntry",
    });
    const child = execution(entry, { "installer/official/linux-command": "runChild" });
    const selected = execution(current, {
        "bin/codex-enhancer": "start",
        "installer/official/control": "requireTrustedDevice",
    });
    const samples = [selected, child, desktop];
    const handoff = confirmHandoff(samples, entry, current);
    const record = {
        handoff,
        selection: { entry },
        access: { installed: { status: "admitted", release: current } },
    };
    verifyHandoff(record);
    assert.throws(() => verifyHandoff({ ...record, selection: { entry: current } }));
    for (const process of samples) {
        assert.throws(() =>
            confirmHandoff(
                samples.filter((s) => s !== process),
                entry,
                current,
            ),
        );
        assert.throws(() => confirmHandoff([...samples, process], entry, current));
        const missing = structuredClone(process);
        missing.result[0].functions[0].ranges[0].count = 0;
        assert.throws(() =>
            confirmHandoff(
                samples.map((s) => (s === process ? missing : s)),
                entry,
                current,
            ),
        );
    }
    const direct = execution(current, {
        "installer/official/linux-command": "runLinuxDesktopEntry",
    });
    assert.equal(confirmHandoff([direct, selected], current, current).processes, 2);
    assert.throws(() => confirmHandoff([selected, child, direct], entry, current));
});
