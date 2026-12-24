import assert from "node:assert/strict";
import test from "node:test";
import { getLocale, setLocale } from "../core.js";
import { migrationPathError, migrationPrefix } from "../wire/migration.js";
import { migrationDetail, migrationDiagnostics } from "./migration.js";

test("legacy migration errors preserve wire data and the user's paths across locales", (t) => {
    const initial = getLocale();
    t.after(() => setLocale(initial));
    const raw = "/path/用户项目：{x}.json";
    for (const key of Object.keys(migrationPrefix) as (keyof typeof migrationPrefix)[]) {
        const error = migrationPathError(key, raw);
        setLocale("en-US");
        assert.equal(migrationDetail(error.message)?.endsWith(raw), true);
        assert.doesNotMatch(
            migrationDetail(error.message)?.slice(0, -raw.length) ?? "",
            /[\p{Script=Han}]/u,
        );
        setLocale("zh-CN");
        assert.equal(migrationDetail(error.message), error.message);
        assert.equal(error.kind, key);
    }
    for (const [source, render] of migrationDiagnostics) {
        setLocale("en-US");
        assert.doesNotMatch(render(), /[\p{Script=Han}]/u);
        setLocale("zh-CN");
        assert.equal(render(), source);
    }
    assert.equal(migrationDetail("external: " + raw), undefined);
});
