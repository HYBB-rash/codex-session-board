import assert from "node:assert/strict";
import test from "node:test";
import { rpcContract, verifyRpcCache } from "../../../scripts/compatibility/rpc-contract.mjs";
import { cached } from "./rpc-fixture.mjs";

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
