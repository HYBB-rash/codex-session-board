import assert from "node:assert/strict";
import test from "node:test";
import { matchMacNetwork } from "./mac-network.js";

const server = 100;
const listener = ",state,\nDesktop.100,,\ntcp4 127.0.0.1:10100<->*:*,Listen,\n";
const peer = "tcp4 127.0.0.1:10100<->127.0.0.1:10200,Established,\n";
const reverse = `node.${process.pid},,\ntcp4 127.0.0.1:10200<->127.0.0.1:10100,Established,\n`;
const csv = listener + peer + reverse;

test("Mac network evidence rejects a partial CSV, non-loopback binds and every extra listener", () => {
    const valid = (listing: string) => matchMacNetwork(listing, server, 10100, false);
    assert.ok(valid(listener));
    assert.ok(valid(`${csv}other.3,,\ntcp6 *.3456<->*.*,Listen,\n`));
    for (const bad of [
        "",
        ",state,\n",
        listener.slice(0, -1),
        listener.replace(".100", ".101"),
        listener.replace("127.0.0.1", "*"),
        listener.replace("127.0.0.1", "0.0.0.0"),
        listener.replace("127.0.0.1", "127.0.0.2"),
        listener.replace("Listen", "unknown"),
        `${listener}tcp6 ::1.10100<->*.*,Listen,\n`,
        `${listener}other.3,,\ntcp6 *.10100<->*.*,Listen,\n`,
        `${listener}tcp4 *:10100<->*:*,Listen,\n`,
        `${listener}tcp46 *.10100<->*.*,Listen,\n`,
        `${listener}tcp4 127.0.0.1:10100<->*:*,Listen,\n`,
        `${listener}invalid\n`,
    ])
        assert.ok(!valid(bad), bad);
});

test("Mac network evidence pairs the exact controller port with the server's reverse tuple", () => {
    const valid = (listing: string) => matchMacNetwork(listing, server, 10100, true, 10200);
    assert.ok(valid(csv));
    assert.ok(!matchMacNetwork(csv, server, 10100, true));
    assert.ok(!matchMacNetwork(csv, server, 10100, true, 10201));
    assert.ok(!valid(listener + peer));
    assert.ok(!valid(listener + reverse));
    assert.ok(!valid(`${listener}other.1,,\n${peer}${reverse}`));
    assert.ok(!valid(csv + reverse));
    assert.ok(!valid(csv.replace("Established", "TimeWait")));
});
