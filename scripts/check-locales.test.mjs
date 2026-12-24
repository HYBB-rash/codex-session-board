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

import { checkPresentation } from "./check-localized-surfaces.mjs";

test("visible output must use resources, independent of script and language", () => {
    for (const [file, markup] of [
        ["src/ui/Board.vue", "<template><button>Open</button></template>"],
        ["src/ui/Board.vue", '<template><input aria-label="搜索" /></template>'],
        [
            "src/ui/Board.vue",
            "<template><input :placeholder=\"ready ? 'Ready' : hint\" /></template>",
        ],
        ["src/ui/Board.vue", '<template><div>{{ ok ? t("ok") : "未连接" }}</div></template>'],
        ["src/ui/Card.tsx", "<div>等待输入</div>"],
        ["src/ui/Card.tsx", '<button aria-description={busy ? "Loading" : label} />'],
        ["src/ui/Card.tsx", '<button>{text || "Read"}</button>'],
        ["src/ui/actions.ts", 'const command = { name: "Edit" };'],
        ["src/ui/actions.ts", "item.title = `Details for ${name}`;"],
        ["src/ui/empty.ts", 'ports.announce(() => "Not allowed");'],
        ["src/runtime/host.ts", 'page.textContent="切换";'],
        ["src/runtime/host.ts", 'button.setAttribute("aria-label","Stop");'],
        ["src/bin/app.ts", 'console.log("Try again");'],
        ["src/installer/setup.ts", 'throw new Error("请退出");'],
    ]) {
        assert.ok(checkPresentation(file, markup).length, markup);
    }
});
test("diagnostic logs, CSS and native selectors do not become translation resources", () => {
    const source = `
        const menu = <button title={label("more")}>{session.title}</button>;
        if (button.getAttribute("aria-label")==="停止") return;
        const state = { reason:"project-unavailable", action:"search" };
        style.textContent = "h1 {display:block}";
        console.debug("原生窗口");
        ports.announce(() => common("save"));
    `;
    assert.deepEqual(checkPresentation("src/ui/Board.tsx", source), []);
    assert.deepEqual(
        checkPresentation(
            "src/ui/Board.vue",
            '<template><div :title="name">{{ name }}</div></template>',
        ),
        [],
    );
});
