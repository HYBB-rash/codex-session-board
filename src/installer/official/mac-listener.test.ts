import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { sharedListenerRejection } from "./mac-listener.js";
import { macDescriptorsMatch } from "./mac-process.js";
import type { OwnerRejection } from "./proof.js";

const build = `26.1212.21740:${"a".repeat(64)}`;
const listener = (pid: number) => `p${pid}\nu501\nf68\ntIPv4\nn127.0.0.1:10100\nTST=LISTEN\n`;
const client = `p${process.pid}\nu501\nf9\ntIPv4\nn127.0.0.1:10200->127.0.0.1:10100\nTST=ESTABLISHED\n`;
const reverse = `f10\ntIPv4\nn127.0.0.1:10100->127.0.0.1:10200\nTST=ESTABLISHED\n`;
const host = listener(220),
    child = listener(221);
const both = host + reverse + child + client;

test("only the measured Mac build may request proof for one matching extra listener", (t) => {
    const native = createRequire(__filename)(
        "./mac-listener.js",
    ) as typeof import("./mac-listener.js");
    const rejection = t.mock.method(native, "sharedListenerRejection", () => undefined);
    const accept = (rows: string, id = build) =>
        macDescriptorsMatch(rows, 220, 501, 10100, true, 10200, undefined, id);
    for (const wrong of [
        listener(222) + both,
        both.replace("p221", "p220"),
        both.replace("p220", "p222"),
        both.replace("f68", "f69"),
        both.replace("f68", "f68bad"),
        both.replace("u501", "u502"),
        both.replace("IPv4", "IPv6"),
        both.replace("127.0.0.1", "*"),
    ])
        assert.ok(!accept(wrong));
    assert.ok(!accept(both, "26.1209.41427"));
    assert.ok(!accept(both, ""));
    assert.equal(rejection.mock.callCount(), 0);
    assert.ok(accept(both));
    assert.deepEqual(rejection.mock.calls[0]?.arguments, [220, 221, 68, 10100]);
    assert.ok(accept(child + host + reverse + client));
    assert.ok(!accept(host + child + reverse + client));
    assert.ok(!accept(host + reverse + child + reverse + client));
    assert.ok(!accept(host + reverse + child));
    assert.ok(!accept(both.replace("10200->", "10201->")));
});

test("a shared listener cannot be authorized by a family relationship or cached success", (t) => {
    const native = createRequire(__filename)(
        "./mac-listener.js",
    ) as typeof import("./mac-listener.js");
    let outcome: OwnerRejection | undefined;
    const prove = t.mock.method(native, "sharedListenerRejection", () => outcome);
    const reasons: string[] = [];
    const check = () =>
        macDescriptorsMatch(
            both,
            220,
            501,
            10100,
            false,
            undefined,
            (why) => reasons.push(why),
            build,
        );
    assert.ok(check());
    const failures = ["listener-owner", "listener-object", "listener-proof"] as const;
    for (const reason of failures) {
        outcome = reason;
        assert.ok(!check());
    }
    assert.deepEqual(reasons, failures);
    assert.equal(prove.mock.callCount(), 4);
});

test("an absent native tool or a fake caller cannot attest a CUA listener", () => {
    assert.ok(sharedListenerRejection(process.pid, process.pid, 68, 10100));
});
