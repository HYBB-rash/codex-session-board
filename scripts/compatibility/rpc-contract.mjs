import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { sha256 } from "./workspace.mjs";

const { fedora51550 } = createRequire(import.meta.url)(
    "../../src/extensions/desktop/fedora-modules.ts",
);

const current = {
    iDH4: { l: 0 },
    l00C: { M: "object", V: "object" },
    Dgwo: { V: 2 },
    PhR6: { D: "object" },
    Biv6: { s: "getter", hO: "getter" },
    bFv1: { P: "object" },
};
const previous = {
    ...current,
    iDH4: { lv: 0 },
    l00C: { VN: "object" },
    Biv6: { qX: "getter", ok: "getter" },
};

const keys = Object.keys(current);
const renamed = Object.fromEntries(keys.map((key) => [key, fedora51550[key]]));
export const rpcModules = [...keys, ...Object.values(renamed)];

export function rpcContract({ records, build }) {
    const aliases = build?.version === "26.1218.51550" ? renamed : undefined;
    const rows = keys.map((key) => {
        const id = aliases?.[key] ?? key;
        const matches = records.filter((r) => r.archive === "webview.asar" && r.id === id);
        assert.equal(matches.length, 1, `missing or ambiguous RPC factory: ${id}`);
        const [row] = matches;
        assert.match(row.sha256, /^[0-9a-f]{64}$/);
        assert.deepEqual(row.unresolved, []);
        return row;
    });
    const profiles = (aliases ? [current] : [current, previous]).filter((profile) =>
        rows.every(({ exports }, index) =>
            Object.keys(profile[keys[index]]).every((key) => exports.includes(key)),
        ),
    );
    assert.equal(profiles.length, 1, "unsupported or mixed RPC export contract");
    const [profile] = profiles;
    return {
        kind: profile === current ? "scoped-client" : "host",
        ...(aliases && { aliases }),
        modules: rows.map(({ id, entry, sha256 }, index) => ({
            id,
            entry,
            sha256,
            shape: profile[keys[index]],
        })),
    };
}

export function verifyRpcCache(contract, samples) {
    const { modules, kind, aliases } = contract;
    const profile = kind === "scoped-client" ? current : previous;
    assert(["scoped-client", "host"].includes(kind));
    if (aliases !== undefined) {
        assert.equal(kind, "scoped-client");
        assert.deepEqual(aliases, renamed);
    }
    assert.deepEqual(
        modules.map((x) => x.id),
        keys.map((key) => aliases?.[key] ?? key),
    );
    assert.equal(samples.length, modules.length);
    for (const [index, { id, source, shape }] of samples.entries()) {
        const row = modules[index];
        assert.equal(id, row.id);
        assert.deepEqual(row.shape, profile[keys[index]]);
        for (const [key, value] of Object.entries(row.shape))
            assert.equal(shape[key], value, `wrong RPC export: ${id}.${key}`);
        assert(
            [`${id}:(${source})`, `${id}:${source}`, source].some((x) => sha256(x) === row.sha256),
            `RPC factory changed: ${id}`,
        );
    }
}
