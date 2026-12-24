import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { getLocale, locales, readText, setLocale } from "./core.js";
import { diagnosticText, displayDiagnostic, localizedError } from "./diagnostics.js";
import { feedbackText } from "./feedback.js";
import { compatIssue } from "./wire/compat.js";

test("held feedback tracks language without rewriting protocol or external details", (t) => {
    const before = getLocale();
    t.after(() => setLocale(before));
    const raw = compatIssue.expired;
    const expired = diagnosticText(new Error(raw));
    const outside = "未翻译的外部错误 <tag> {host} $&";
    const error = localizedError(() => feedbackText("refresh"));
    const render = diagnosticText(error);
    for (const [lang, label, failure] of [
        ["zh-CN", "本地看板访问权限已失效", "刷新失败，请稍后再试。"],
        ["en-US", "Local board access has expired.", "Couldn’t refresh. Try again later."],
    ] as const) {
        setLocale(lang);
        assert.equal(compatIssue.expired, raw);
        assert.equal(readText(expired), label);
        assert.equal(displayDiagnostic(outside), outside);
        assert.equal(readText(render), failure);
        assert.equal(error.message, failure);
    }
});

test("only the known part of a parameterized diagnostic is localized", (t) => {
    const locale = getLocale();
    t.after(() => setLocale(locale));
    for (const [source, expected] of [
        ["看板参数无效 board_snapshot", "Invalid board arguments for board_snapshot."],
        ["未知的看板通道：原始值", "Unknown board channel: 原始值"],
        ["看板请求超时：rpc {id}", "Board request timed out: rpc {id}"],
        ["App 拒绝了此操作：原始错误", "The app rejected this action: 原始错误"],
        ["历史核对超时", "The history check timed out."],
    ] as const) {
        setLocale("en-US");
        assert.equal(displayDiagnostic(source), expected);
        setLocale("zh-CN");
        assert.equal(displayDiagnostic(source), source);
    }
});

function* diagnosticEntries() {
    const dir = join(__dirname, "issues");
    for (const file of readdirSync(dir)) {
        if (!file.endsWith(".js") || file.endsWith(".test.js")) continue;
        const resources: Record<string, unknown> = require(join(dir, file));
        for (const [name, entries] of Object.entries(resources)) {
            if (!name.endsWith("Diagnostics")) continue;
            assert.ok(Array.isArray(entries) && entries.length > 0, name);
            for (const [wire, render] of entries as [string, () => string][])
                yield { file, wire, render };
        }
    }
}

test("all fixed wire diagnostics have one registered translation", (t) => {
    const before = getLocale();
    t.after(() => setLocale(before));
    const registered = new Map<string, string>();
    for (const { file, wire, render } of diagnosticEntries()) {
        assert.ok(!registered.has(wire), `${file} duplicates ${registered.get(wire)}: ${wire}`);
        registered.set(wire, file);
        for (const locale of locales) {
            setLocale(locale);
            const message = render();
            assert.ok(message && message !== "—", `${locale}: ${wire}`);
            if (locale === "en-US") assert.doesNotMatch(message, /\p{Script=Han}/u);
            assert.equal(displayDiagnostic(wire), message, `${file} (${locale}): ${wire}`);
        }
    }
    assert.ok(registered.size > 0);
});
