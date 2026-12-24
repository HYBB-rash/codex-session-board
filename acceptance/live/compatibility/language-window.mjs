import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { record } from "./trial.mjs";

const profile = `[...document.querySelectorAll("button[aria-label]")].find(x=>x.checkVisibility()&&["打开个人资料菜单","Open profile menu"].includes(x.ariaLabel))`;
const settings = `[...document.querySelectorAll('[role=menuitem]')].find(x=>x.checkVisibility()&&/^(Settings|设置)/.test(x.innerText))`;
const language = `[...document.querySelectorAll('button[aria-haspopup=dialog]')].find(x=>x.checkVisibility()&&/^(简体中文|English)/.test(x.innerText))`;
const back = `[...document.querySelectorAll('[role=link],button')].find(x=>x.checkVisibility()&&/^(Back to app|返回应用)/i.test(x.innerText))`;

function capture() {
    const tasks = document.querySelector("[data-codex-enhancer-tasks]");
    const group = tasks.shadowRoot.querySelector('[data-task-state="review"]');
    const root = document.documentElement;
    const host = window.__officialBridgeHost;
    const changes = [];
    const watcher = new MutationObserver((events) => {
        for (const event of events) changes.push([event.oldValue, root.lang]);
    });
    watcher.observe(root, { attributeFilter: ["lang"], attributeOldValue: true });
    window.languageContinuity = () => ({
        changes,
        root: root === document.documentElement,
        host: !!host && host === window.__officialBridgeHost,
        sidebar: tasks === document.querySelector("[data-codex-enhancer-tasks]"),
        sameGroup: group.isConnected,
        collapsed: !group.open,
    });
    window.languageContinuity.stop = () => {
        watcher.disconnect();
        delete window.languageContinuity;
    };
}

async function activate({ wait, ev, click }, element) {
    await wait(`!!(${element})?.checkVisibility()`, element);
    await ev(`(${element}).scrollIntoView({block:'center'})`);
    await delay(160);
    await click(element);
}

async function chooseNative(ui, locale) {
    await activate(ui, profile);
    await activate(ui, settings);
    await activate(ui, language);
    await activate(ui, `document.querySelector('[role=option][data-value="${locale}"]')`);
    await ui.wait(`document.documentElement.lang === "${locale}"`, "native language change");
    await activate(ui, back);
}

async function verifyMenu({ ev, wait, click, key, next }, { button, menu, items }, locale) {
    await wait(`${button}?.ariaLabel.includes("Enhancer")`, "enhanced mode control");
    await next();
    await click(button);
    await wait(`!!${menu}?.querySelector("[data-codex-enhancer-choice]")`, "enhanced mode menu");
    const observation = await ev(`({
        browser: navigator.language,
        intl: Intl.DateTimeFormat().resolvedOptions().locale,
        document: document.documentElement.lang,
        wordmark: ${button}.textContent.trim(),
        label: ${button}.ariaLabel,
        rows: ${items}.map(x=>x.innerText.split("\\n")),
        continuity: window.languageContinuity()
    })`);
    record("language-menu", observation);
    assert.equal(observation.browser, process.env.SYSTEM_LOCALE);
    assert.equal(observation.intl, process.env.SYSTEM_LOCALE);
    assert.equal(observation.document, locale);
    const work = locale === "zh-CN" ? "ChatGPT 工作" : "ChatGPT Work";
    assert.deepEqual(
        observation.rows.map(([title]) => title),
        [work, "Codex", "Enhancer"],
    );
    const { root, host, sidebar, sameGroup, collapsed, changes } = observation.continuity;
    assert(
        root && host && sidebar && sameGroup && collapsed,
        "lost the sidebar or its collapsed group",
    );
    await key("Escape");
    await wait(`${button}?.ariaExpanded==="false"`, "mode menu closed");
    return changes;
}

export async function nativeLanguages(ui, controls) {
    const locale = process.env.APP_LOCALE;
    const other = locale === "zh-CN" ? "en-US" : "zh-CN";
    const review = `${controls.tasks}?.shadowRoot.querySelector('[data-task-state="review"]')`;
    await ui.wait(`${review}?.open`, "expanded review group");
    await ui.next();
    await ui.click(`${review}.querySelector("summary")`);
    await ui.wait(`!${review}.open`, "collapsed review group");
    await ui.client.call(capture);
    try {
        assert.deepEqual(await verifyMenu(ui, controls, locale), []);
        const changes = [];
        for (const [from, to] of [
            [locale, other],
            [other, locale],
        ]) {
            await chooseNative(ui, to);
            changes.push([from, to]);
            assert.deepEqual(await verifyMenu(ui, controls, to), changes);
            await ui.screenshot(`language-${to}`);
        }
    } finally {
        await ui.ev("window.languageContinuity.stop()");
    }
}
