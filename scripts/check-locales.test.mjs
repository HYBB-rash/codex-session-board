import assert from "node:assert/strict";
import { test } from "node:test";
import ts from "typescript";
import { checkCatalog } from "./check-locales.mjs";

test("catalog validation rejects incomplete languages, parameters and plural forms", () => {
    const check = (definition) => checkCatalog("sample.ts", `messages({example: ${definition}})`);
    for (const entry of [
        '{"en-US":"Open"}',
        '{"en-US":"Open","zh-CN":" "}',
        '{"en-US":"打开","zh-CN":"打开"}',
        '{"en-US":"Open {item}","zh-CN":"Open {item}"}',
        '{"en-US":"Close","zh-CN":"Dismiss"}',
        '{"en-US":"Open","zh-CN":"{what"}',
        '{"en-US":"Open {item}","zh-CN":"打开 {who}"}',
        '{"en-US":{other:"{count} tasks"},"zh-CN":"{count} 项"}',
        '{"en-US":{one:"One task",other:"{count} tasks"},"zh-CN":"{count} 项"}',
        '{"en-US":"Open","zh-CN":"打开","zh-CN":"开启"}',
        '{"en-US":"Open","zh-CN":"打开","fr":"Ouvrir"}',
    ])
        assert.equal(check(entry).length, 1, entry);
    assert.deepEqual(check('{"en-US":"Codex","zh-CN":"Codex"}'), []);
    assert.deepEqual(check('{"en-US":"{action} ({key})","zh-CN":"{action} ({key})"}'), []);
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
        ["src/ui/actions.ts", `item.title = \`Details for \${name}\`;`],
        ["src/ui/empty.ts", 'ports.announce(() => "Not allowed");'],
        ["src/runtime/host.ts", 'page.textContent="切换";'],
        ["src/runtime/host.ts", 'button.setAttribute("aria-label","Stop");'],
        ["scripts/emit-node.mjs", 'throw new Error("Skipped output");'],
        ["scripts/distribution/build.mjs", 'console.error("编译失败");'],
        ["src/ui/entry/standalone/vite.config.mts", 'throw new Error("Missing script");'],
        ["src/bin/app.ts", 'console.log("Try again");'],
        ["src/installer/setup.ts", 'throw new Error("请退出");'],
    ]) {
        assert.ok(checkPresentation(file, markup).length, markup);
    }
});
test("diagnostic logs, CSS and native selectors do not become translation resources", () => {
    assert.deepEqual(
        checkPresentation(
            "src/ui/entry/standalone/vite.config.mts",
            'plugin({ name: "session-board-assets" });',
        ),
        [],
    );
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

import { checkBoundaries } from "./check-locale-boundaries.mjs";

test("state, persistence and component identity cannot come from a translation", () => {
    const header = 'import { stateName as name } from "../i18n/common.js";\n';
    for (const code of [
        'if (name(state) === "To review") work();',
        'switch (name(state)) {case "待处理": break}',
        "const item = { id: name(state) };",
        "<div key={name(state)} />",
        'storage.setItem("group", JSON.stringify([name(state)]));',
    ])
        assert.ok(checkBoundaries("src/ui/rows.tsx", header + code).length, code);
    for (const attr of [
        ':key="name(state)"',
        ':disabled="name(state) === selected"',
        'v-if="name(state) === selected"',
    ])
        assert.ok(
            checkBoundaries(
                "src/ui/rows.vue",
                `<template><div ${attr}/></template><script setup lang="ts">${header}</script>`,
            ).length,
            attr,
        );
    assert.deepEqual(
        checkBoundaries(
            "src/ui/Card.tsx",
            `${header}const item = <div key={state} data-id={card.id}>{name(state)}</div>;`,
        ),
        [],
    );
    assert.deepEqual(
        checkBoundaries(
            "src/ui/sort.ts",
            `${header}function display(state) { return name("sentence", { state: name(state) }); }`,
        ),
        [],
    );
});

test("business dependencies distinguish stable wire facts from translated display names", () => {
    for (const path of ["src/extensions/placement.ts", "src/runtime/board/ops.ts"]) {
        assert.equal(checkBoundaries(path, 'import {common} from "../i18n/common.js"').length, 1);
        assert.deepEqual(
            checkBoundaries(path, 'import {legacy} from "../i18n/wire/compat.js"'),
            [],
        );
    }
});

import { checkSelectors } from "./check-localized-selectors.mjs";

test("browser checks locate state independently from localized assertions or fixture data", () => {
    const labels = new Set();
    const catalog = 'messages({review:{"zh-CN":"待审阅","en-US":"To review"}})';
    assert.deepEqual(checkCatalog("example.ts", catalog, labels), []);
    const check = (text) => checkSelectors("board.mjs", text, labels);
    for (const invalid of [
        'await until(()=>column.textContent.includes("待审阅"));',
        'rows.find(x=>x.ariaLabel==="To review")?.click();',
        'if (node.innerText.trim() === "待审阅") return;',
        "find('[aria-label=\"To review\"]').click();",
    ])
        assert.equal(check(invalid).length, 1, invalid);
    assert.deepEqual(
        check(`
        await until(()=>row.dataset.state==="review");
        requireInBrowser(row.textContent==="To review","wrong language");
        assert.equal(title.ariaLabel,"待审阅");
        await until(()=>reply.textContent==="Example user data");
        list.find(row=>row.dataset.id===title.id)?.click();
    `),
        [],
    );
});

function diagnosticLines(source) {
    const filename = ts.sys.resolvePath("translation-usage.ts");
    const options = {
        strict: true,
        skipLibCheck: true,
        types: [],
        target: ts.ScriptTarget.ES2023,
        module: ts.ModuleKind.NodeNext,
        noEmit: true,
    };
    const host = ts.createCompilerHost(options);
    const load = host.getSourceFile;
    host.getSourceFile = (path, version, ...rest) =>
        path === filename
            ? ts.createSourceFile(path, source, version, true)
            : load(path, version, ...rest);
    const program = ts.createProgram([filename], options, host);
    const file = program.getSourceFile(filename);
    return program
        .getSemanticDiagnostics(file)
        .map(({ start }) => file.getLineAndCharacterOfPosition(start).line);
}

test("message signatures enforce real keys, complete arguments and numeric plural counts", () => {
    const valid = [
        'import { messages } from "./src/i18n/core.js";',
        'import { common, stateName } from "./src/i18n/common.js";',
        'import { browse } from "./src/i18n/browse.js";',
        'stateName("in_progress");',
        'common("count", {count: 0});',
        'browse("clear", {name: "Demo", label: "Project"});',
    ];
    const invalid = [
        'stateName("missing");',
        'stateName("blocked", {count: 2});',
        'common("count");',
        'common("count", {count: "2"});',
        'common("count", {count: 2, extra: 0});',
        'browse("clear", {name: "Demo"});',
        'browse("clear", {name: "Demo", label: null});',
        'messages({incomplete: {"en-US":"Missing"}});',
    ];
    const source = [...valid, ...invalid].join("\n");
    assert.deepEqual(
        [...new Set(diagnosticLines(source))],
        invalid.map((_, i) => valid.length + i),
    );
});
