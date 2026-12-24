import assert from "node:assert/strict";
import test from "node:test";
import { getLocale, setLocale } from "../../i18n/core.js";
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
            (_, kind) => alerts.push(kind),
        );
        check("ready");
        check("ready");
        check("retired");
        assert.deepEqual(alerts, ["pending"]);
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
            (_, kind) => alerts.push(kind),
        );
        check("retired");
        check("retired");
        assert.deepEqual(alerts, [target === unknown ? "unsupported" : "recheck"]);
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
            (_, kind) => alerts.push(kind),
        );
        check("ready");
        check("ready");
        check("retired");
        assert.equal(reads, 1);
        assert.deepEqual(alerts, ["unsupported"]);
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

test("update notices use the current language at delivery without changing the detected versions", (t) => {
    const previousLanguage = getLocale();
    t.after(() => setLocale(previousLanguage));
    for (const [language, pending, upgrade, unsupported] of [
        ["zh-CN", "目标尚无法确认", "仍可使用官方升级按钮", "该版本尚未适配"],
        ["en-US", "could not be verified", "official update button", "not supported yet"],
    ] as const) {
        const alerts: string[] = [];
        const notice = (target: string) =>
            clientUpdateNotice(
                original,
                () => target,
                (text) => alerts.push(text),
            );
        const ready = notice(original);
        const changed = notice(unknown);
        setLocale(language);
        ready("ready");
        changed("ready");
        assert.equal(alerts.length, 2);
        assert.ok(alerts[0] && alerts[1]);
        assert.ok(alerts[0].includes(pending) && alerts[0].includes(upgrade));
        assert.doesNotMatch(alerts[0], /26\.1215\.40051/);
        assert.ok(alerts[1].includes(unsupported));
        assert.match(alerts[1], /26\.1212\.42035.*26\.1215\.40051/);
    }
});
