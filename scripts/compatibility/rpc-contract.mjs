import assert from "node:assert/strict";
import { sha256 } from "./workspace.mjs";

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

export const rpcModules = Object.keys(current);
export function rpcContract({ records }) {
    const rows = rpcModules.map((id) => {
        const matches = records.filter((r) => r.archive === "webview.asar" && r.id === id);
        assert.equal(matches.length, 1, `missing or ambiguous RPC factory: ${id}`);
        const [row] = matches;
        assert.match(row.sha256, /^[0-9a-f]{64}$/);
        assert.deepEqual(row.unresolved, []);
        return row;
    });
    const profiles = [current, previous].filter((profile) =>
        rows.every(({ id, exports }) =>
            Object.keys(profile[id]).every((key) => exports.includes(key)),
        ),
    );
    assert.equal(profiles.length, 1, "unsupported or mixed RPC export contract");
    const [profile] = profiles;
    return {
        kind: profile === current ? "scoped-client" : "host",
        modules: rows.map(({ id, entry, sha256 }) => ({ id, entry, sha256, shape: profile[id] })),
    };
}

export function verifyRpcCache(contract, samples) {
    const { modules, kind } = contract;
    const profile = kind === "scoped-client" ? current : previous;
    assert(["scoped-client", "host"].includes(kind));
    assert.deepEqual(
        modules.map((x) => x.id),
        rpcModules,
    );
    assert.equal(samples.length, modules.length);
    for (const [index, { id, source, shape }] of samples.entries()) {
        const row = modules[index];
        assert.equal(id, row.id);
        assert.deepEqual(row.shape, profile[id]);
        for (const [key, value] of Object.entries(row.shape))
            assert.equal(shape[key], value, `wrong RPC export: ${id}.${key}`);
        assert(
            [`${id}:(${source})`, `${id}:${source}`, source].some((x) => sha256(x) === row.sha256),
            `RPC factory changed: ${id}`,
        );
    }
}
