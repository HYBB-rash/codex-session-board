import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCatalog } from "./check-locales.mjs";

test("catalog validation rejects incomplete languages, parameters and plural forms", () => {
    const check = (definition) => checkCatalog("sample.ts", `messages({example: ${definition}})`);
    for (const entry of [
        '{"en-US":"Open"}',
        '{"en-US":"Open","zh-CN":" "}',
        '{"en-US":"打开","zh-CN":"打开"}',
        '{"en-US":"Open","zh-CN":"{what"}',
        '{"en-US":"Open {item}","zh-CN":"打开 {who}"}',
        '{"en-US":{other:"{count} tasks"},"zh-CN":"{count} 项"}',
        '{"en-US":{one:"One task",other:"{count} tasks"},"zh-CN":"{count} 项"}',
        '{"en-US":"Open","zh-CN":"打开","zh-CN":"开启"}',
        '{"en-US":"Open","zh-CN":"打开","fr":"Ouvrir"}',
    ])
        assert.equal(check(entry).length, 1, entry);
    assert.deepEqual(
        check('{"en-US":{one:"{count} task",other:"{count} tasks"},"zh-CN":"{count} 项"}'),
        [],
    );
});
