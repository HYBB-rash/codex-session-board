import assert from "node:assert/strict";
import test from "node:test";
import { getLocale, messages, setLocale } from "../core.js";
import { commandIssues } from "./issues.js";

test("the same command rejection retains its identity independently of presentation", (t) => {
    const current = getLocale();
    t.after(() => setLocale(current));
    const issue = commandIssues(
        messages({
            absent: { "en-US": "Missing {file}", "zh-CN": "缺少 {file}" },
            stopped: { "en-US": "Stopped", "zh-CN": "已停止" },
        }),
    );
    const file = "foo/会议-en-{file}";
    for (const locale of ["en-US", "zh-CN"] as const) {
        setLocale(locale);
        const error = issue("absent", { file });
        assert.equal(error.issue, "absent");
        assert.ok(error instanceof Error);
        assert.equal(error.message, locale === "en-US" ? `Missing ${file}` : `缺少 ${file}`);
        assert.equal(issue("stopped").issue, "stopped");
    }
});
