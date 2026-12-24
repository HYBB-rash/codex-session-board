import assert from "node:assert/strict";
import test from "node:test";
import {
    bindLocale,
    formatDateTime,
    formatNumber,
    getLocale,
    matchLocale,
    messages,
    onLocale,
    resolveLocale,
    setLocale,
} from "./core.js";

test("client, system, manual preference and unsupported script matching are independent", () => {
    for (const system of ["en-US", "zh-CN"]) {
        for (const client of ["en-US", "zh-CN"]) {
            assert.equal(resolveLocale("auto", client, system), client);
            assert.equal(resolveLocale(system, client, "fr"), system);
        }
        for (const unavailable of [undefined, "", "und", "und-CN", "und-Latn-US", "und-Hans"])
            assert.equal(resolveLocale("auto", unavailable, system), system);
        assert.equal(resolveLocale("__proto__", "fr-FR", ["es", system]), system);
    }
    assert.equal(resolveLocale("auto", "zh-Hant", "de"), "en-US");
    assert.equal(matchLocale("zh-TW"), undefined);
    assert.equal(matchLocale("zh_Hans_HK"), "zh-CN");
    assert.equal(matchLocale("zh_SG.UTF-8"), "zh-CN");
    assert.equal(matchLocale("zh"), "zh-CN");
    assert.equal(matchLocale("EN-gb-u-ca-gregory"), "en-US");
    assert.equal(matchLocale("en-Invalid-!"), undefined);
    assert.equal(matchLocale(null), undefined);
});

test("offline typed resources use locale plurals, formats and single-pass interpolation", () => {
    const text = messages({
        count: {
            "en-US": { one: "{who} has {count} task", other: "{who} has {count} tasks" },
            "zh-CN": "{who} 有 {count} 项任务",
        },
    });
    const lifetime = new AbortController();
    const cell = { value: getLocale() };
    bindLocale(cell, lifetime.signal);
    const seen: string[] = [];
    onLocale(() => seen.push(getLocale()), lifetime.signal);
    const who = "{count} <$&>";
    assert.equal(text("count", { count: 1, who }), "{count} <$&> has 1 task");
    assert.equal(text("count", { count: 0, who }), "{count} <$&> has 0 tasks");
    assert.equal(text("count", { count: 1024, who }), "{count} <$&> has 1,024 tasks");
    assert.equal(formatNumber(2500), "2,500");
    const english = formatDateTime(1000000);
    setLocale("zh-CN");
    setLocale("zh-CN");
    assert.notEqual(formatDateTime(1000000), english);
    assert.equal(text("count", { count: 1, who }), "{count} <$&> 有 1 项任务");
    assert.equal(cell.value, "zh-CN");
    lifetime.abort();
    setLocale("en-US");
    assert.equal(cell.value, "zh-CN");
    assert.deepEqual(seen, ["zh-CN"]);
});

test("missing and malformed translations fall back locally without exposing message keys", () => {
    const text = messages({
        empty: { "en-US": "Empty", "zh-CN": " " },
        damaged: { "en-US": "Readable", "zh-CN": "损\uFFFD" },
        field: { "en-US": "Hi {name}", "zh-CN": "{wrong}" },
        lost: { "en-US": "Hello", "zh-CN": undefined as unknown as string },
    });
    setLocale("zh-CN");
    assert.equal(text("empty"), "Empty");
    assert.equal(text("damaged"), "Readable");
    assert.equal(text("field", { name: "Jane" }), "Hi Jane");
    assert.equal(text("lost"), "Hello");
    assert.equal(text("missing" as "empty"), "—");
    setLocale("en-US");
});
