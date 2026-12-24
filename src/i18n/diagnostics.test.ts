import assert from "node:assert/strict";
import test from "node:test";
import { getLocale, readText, setLocale } from "./core.js";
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
