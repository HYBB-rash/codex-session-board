import assert from "node:assert/strict";
import test from "node:test";
import { officialEnvironment } from "../../installer/official/host-integrity.js";
import { getLocale, setLocale } from "../core.js";
import { commandLocale, initializeCommandLocale } from "./locale.js";

test("the launcher and CLI choose the process language before the system, without a client", () => {
    const primary = {
        LANG: "en_US.UTF-8",
        LC_MESSAGES: "zh_CN.UTF-8",
        LC_ALL: "en_GB",
    };
    assert.equal(commandLocale(primary, "zh"), "en-US");
    assert.equal(commandLocale({ ...primary, LC_ALL: "" }, "en"), "zh-CN");
    assert.equal(commandLocale({ LANG: "en", LANGUAGE: "ru:zh:en" }, "en"), "zh-CN");
    assert.equal(commandLocale({ LANG: "C.UTF-8", LANGUAGE: "zh" }, "zh"), "en-US");
    assert.equal(commandLocale({}, "zh-Hans"), "zh-CN");
    assert.equal(commandLocale({}, "de"), "en-US");
    assert.equal(commandLocale({ CODEX_ENHANCER_LANGUAGE: "auto" }, "zh"), "zh-CN");
    assert.equal(commandLocale({ CODEX_ENHANCER_LANGUAGE: "en" }, "zh"), "en-US");
    assert.equal(commandLocale({ CODEX_ENHANCER_LANGUAGE: "zh_TW" }, "en"), "en-US");
});

test("a native launcher can carry the OS UI language without changing the official environment", (t) => {
    const current = getLocale();
    const previous = process.env;
    t.after(() => {
        setLocale(current);
        process.env = previous;
    });
    process.env = { LANG: "en_US.UTF-8", CODEX_ENHANCER_UI_LANGUAGES: "fr:zh-SG:en" };
    initializeCommandLocale();
    assert.equal(getLocale(), "zh-CN");
    process.env = { ...process.env, CODEX_ENHANCER_LANGUAGE: "en-US" };
    initializeCommandLocale();
    assert.equal(getLocale(), "en-US");
    assert.deepEqual(officialEnvironment(), { LANG: "en_US.UTF-8" });
});
