import assert from "node:assert/strict";
import test from "node:test";
import { rpcContract, verifyRpcCache } from "../../../scripts/compatibility/rpc-contract.mjs";
import { cached } from "./rpc-fixture.mjs";

test("the remapped Fedora window must match one reviewed, complete set of cached RPC modules", () => {
    const { records, samples } = cached();
    const build = { version: "26.1218.51550" };
    const ids = ["qVVw", "RwRR", "tR6j", "pbGb", "qFGj", "xSXo"];
    const next = records.map((row, index) => ({ ...row, id: ids[index] }));
    const observed = samples.map((sample, index) => ({ ...sample, id: ids[index] }));
    const contract = rpcContract({ records: next, build });
    assert.equal(contract.kind, "scoped-client");
    verifyRpcCache(contract, observed);
    assert.throws(() => rpcContract({ records: next, build: { version: "26.1215.41732" } }));
    assert.throws(() => rpcContract({ records, build }));
    assert.throws(() => rpcContract({ records: [...next, next[2]], build }));
    assert.throws(() => rpcContract({ records: [records[0], ...next.slice(1)], build }));
    assert.throws(() => verifyRpcCache(contract, samples));
    assert.throws(() => verifyRpcCache({ ...contract, kind: "host" }, observed));
    assert.throws(() => verifyRpcCache({ ...contract, aliases: { iDH4: "qVVw" } }, observed));
});

test("static selectors must locate every connection and stop owner uniquely within a single family", () => {
    const { records } = cached();
    for (const record of records) {
        assert.throws(() => rpcContract({ records: records.filter((x) => x !== record) }));
        assert.throws(() => rpcContract({ records: [...records, record] }));
    }
    records[1].exports = ["VN"];
    assert.throws(() => rpcContract({ records }), /mixed/);
});
test("a changed or unloaded RPC factory, export or host binding blocks qualification", () => {
    const { contract, samples } = cached();
    verifyRpcCache(contract, samples);
    for (const change of [
        (x) => x.pop(),
        (x) => {
            x[0].id = "other";
        },
        (x) => {
            x[1].source += "different";
        },
        (x) => {
            delete x[1].shape.V;
        },
        (x) => {
            x[2].shape.V = 1;
        },
        (x) => {
            x[4].shape.s = "object";
        },
    ]) {
        const copy = structuredClone(samples);
        change(copy);
        assert.throws(() => verifyRpcCache(contract, copy));
    }
});
