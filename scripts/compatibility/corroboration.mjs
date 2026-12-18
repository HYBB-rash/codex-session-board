import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { regular } from "./workspace.mjs";

const adapter = "src/extensions/desktop/native-modules.ts";

function inert(shape) {
    if (shape === "object") return Object.freeze({});
    if (!Number.isSafeInteger(shape)) return;
    return Object.defineProperty(
        () => {
            throw Error("no native execution in descriptor replay");
        },
        "length",
        { value: shape },
    );
}

function loaded({ id, shape, source }) {
    const exports = Object.fromEntries(
        Object.entries(shape).map(([key, value]) => [key, inert(value)]),
    );
    return {
        c: { [id]: { id, exports } },
        m: { [id]: { toString: () => source } },
    };
}

function resolved(product, site, [mode, registry]) {
    if (site === "mode") return !!product.sidebarMode(loaded(mode))?.lP;
    assert.equal(site, "commands");
    const binding = product.modeCommands(loaded(registry));
    return ["aP", "Zu", "zf"].every((key) => typeof binding?.[key] === "function");
}

export function reproduce(baseline, task, historical) {
    const file = join(baseline, adapter);
    if (!existsSync(file)) {
        assert(historical && task.sites.sidebar, "unsupported production adapter");
        return { historicalOnly: true };
    }
    regular(file);
    const product = createRequire(import.meta.url)(file);
    const results = {};
    for (const [site, spec] of Object.entries(task.sites)) {
        assert.equal(spec.path, adapter);
        const reference = resolved(product, site, task.loaded.reference);
        const candidate = resolved(product, site, task.loaded.candidate);
        assert(
            reference && !candidate,
            `probe and adapter disagree: ${site}; investigate observation or semantics before repair`,
        );
        results[site] = { reference, candidate };
    }
    assert(Object.keys(results).length, "no independent failure");
    return results;
}
