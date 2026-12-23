import assert from "node:assert/strict";
import test from "node:test";
import { officialPackage } from "../official-rpm.js";
import { clientUpdateNotice } from "./client-updates.js";

const original = officialPackage("26.1212.42035");
const previous = officialPackage("26.1212.21740");
const unknown = officialPackage("26.1215.40051");

test("a native ready signal cannot prescribe an unknown upgrade target or block the official action", () => {
    for (const target of [original, "", "invalid"]) {
        const alerts: string[] = [];
        const check = clientUpdateNotice(
            original,
            () => target,
            (message) => alerts.push(message),
        );
        check("ready");
        check("ready");
        check("retired");
        assert.equal(alerts.length, 1);
        assert.match(alerts.join(""), /目标尚无法确认/);
        assert.match(alerts.join(""), /仍可使用官方升级按钮/);
        assert.doesNotMatch(alerts.join(""), /26\.1215\.40051/);
    }
});

test("retiring a controller distinguishes a replaced RPM from loss of identity or a routine close", () => {
    for (const target of [previous, "", "unexpected", "other-1.2.3-1.x86_64"]) {
        const check = clientUpdateNotice(
            previous,
            () => target,
            () => assert.fail("false update"),
        );
        check("retired");
        check("ready");
    }
    for (const target of [original, unknown]) {
        const alerts: string[] = [];
        const check = clientUpdateNotice(
            previous,
            () => target,
            (message) => alerts.push(message),
        );
        check("retired");
        check("retired");
        assert.equal(alerts.length, 1);
        assert.match(
            alerts.join(""),
            target === unknown ? /26\.1215\.40051.*\n该版本尚未适配/ : /重新打开以核验/,
        );
    }
});

for (const version of ["26.1215.41732", "26.1218.51550"]) {
    test(`update ready from ${version} reads the installed version once and advises on an unsupported target`, () => {
        const alerts: string[] = [];
        let reads = 0;
        const check = clientUpdateNotice(
            `${officialPackage(version)}:identity`,
            () => {
                reads++;
                return unknown;
            },
            (message) => alerts.push(message),
        );
        check("ready");
        check("ready");
        check("retired");
        assert.equal(reads, 1);
        assert.equal(alerts.length, 1);
        assert(alerts[0]?.includes(`从 ${version} 变为 26.1215.40051`));
        assert.match(alerts.join(""), /该版本尚未适配/);
    });
}

test("a ready signal without a supported source never reads the installed package", () => {
    for (const identity of [
        undefined,
        "",
        previous,
        unknown,
        "26.1218.51550",
        "unrecognized:identity",
    ]) {
        clientUpdateNotice(
            identity,
            () => assert.fail("unverified source"),
            () => assert.fail("unexpected notice"),
        )("ready");
    }
});
