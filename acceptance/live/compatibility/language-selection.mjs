import assert from "node:assert/strict";
import { openDrawer } from "../composer/native-composer-cdp.mjs";
import { record } from "./trial.mjs";

const board =
    'document.querySelector("[data-codex-enhancer-wide-board]")?.firstElementChild?.shadowRoot';
const field = (id) => `${board}?.getElementById("${id}")`;
const group = field("language-filter");
const view = field("view-open");
const visibility = field("in-progress-visibility");
const labels = {
    "en-US": ["View", "Hide sessions in progress", "Show sessions in progress"],
    "zh-CN": ["视图", "隐藏进行中", "显示进行中"],
};

export const states = {
    "zh-CN": { in_progress: "进行中", review: "待审阅", deferred: "待处理", blocked: "已阻塞" },
    "en-US": {
        in_progress: "In progress",
        review: "To review",
        deferred: "Deferred",
        blocked: "Blocked",
    },
};
const counts = {
    "zh-CN": ["0 条会话", "1 条会话"],
    "en-US": ["0 sessions", "1 session"],
};

function track(threadId) {
    const board = document.querySelector("[data-codex-enhancer-wide-board]").firstElementChild
        .shadowRoot;
    const select = (id) => board.getElementById(id);
    const group = select("language-filter");
    const running = select("column-in_progress");
    const card = running.querySelector(`.card[data-id="${threadId}"]`);
    const sidebar = document.querySelector("[data-codex-enhancer-tasks]").shadowRoot;
    const info = (column) => {
        const count = column.querySelector(".column-count");
        const title = column.querySelector("h2").textContent.trim();
        const group = sidebar.querySelector(`[data-task-state="${column.dataset.state}"]`);
        const side = group.querySelector(".task-count");
        return [
            title,
            column.ariaLabel,
            count.textContent.trim(),
            count.ariaLabel,
            side?.ariaLabel ?? null,
        ];
    };
    window.sampleBoard = () => ({
        columns: Object.fromEntries(
            [...board.querySelectorAll("#board .column")].map((el) => [el.dataset.state, info(el)]),
        ),
        visible: board.querySelector(".board-page").checkVisibility(),
        locale: board.querySelector(".board-page").lang,
        sameMenu: group === select("language-filter"),
        sameColumn: running === select("column-in_progress"),
        sameCard: !!card && running.contains(card),
        selected: group.querySelector('[aria-checked="true"]').dataset.optionId,
        preference: localStorage.getItem("codex-enhancer.language") ?? "auto",
        query: select("search").value,
        labels: [select("view-open").ariaLabel, select("in-progress-visibility").textContent],
    });
}

function locale(id) {
    return id === "auto" ? process.env.APP_LOCALE : id;
}

async function check(ui, option, query) {
    const result = await ui.ev("window.sampleBoard()");
    record("language-board", result);
    const language = locale(option);
    const columns = Object.entries(states[language]).map(([state, title]) => {
        const count = state === "in_progress" ? 1 : 0;
        const label = counts[language][count];
        return [state, [title, title, String(count), label, count ? label : null]];
    });
    assert.deepEqual(result, {
        columns: Object.fromEntries(columns),
        visible: true,
        locale: language,
        sameMenu: true,
        sameColumn: true,
        sameCard: true,
        selected: option,
        preference: option,
        query,
        labels: labels[language].slice(0, 2),
    });
}

async function choose(ui, element) {
    await ui.click(view);
    await ui.wait(`${group}?.checkVisibility()`, "language group");
    await ui.click(element);
    await ui.wait(
        `${board}.activeElement===${view} && ${view}.ariaExpanded==="false"`,
        "refocused View menu",
    );
}

async function visibilityRoundTrip(ui) {
    const column = field("column-in_progress");
    const [, hide, show] = labels[process.env.APP_LOCALE];
    await choose(ui, visibility);
    await ui.wait(`!${column}`, "column hidden");
    assert.equal(await ui.ev(`${visibility}.textContent`), show);
    await choose(ui, visibility);
    await ui.wait(`!!${column}`, "column restored");
    assert.equal(await ui.ev(`${visibility}.textContent`), hide);
}

export async function switchPreference(ui, tasks, threadId, from, to) {
    await openDrawer(ui.client);
    await ui.wait(`${view}?.checkVisibility() && !${view}.disabled`, "View menu");
    await ui.next();
    await ui.click(field("filter-toggle"));
    await ui.wait(`${board}?.activeElement===${field("search")}`, "search focused");
    const query = "Hold this test run";
    await ui.send("Input.insertText", { text: query });
    await ui.wait(
        `!!${board}.querySelector('#column-in_progress .card[data-id="${threadId}"]')`,
        "running card",
    );
    await ui.client.call(track, threadId);
    try {
        await check(ui, from, query);
        await choose(ui, `${group}.querySelector('[data-option-id="${to}"]')`);
        await ui.wait(`${group}?.dataset.value==="${to}"`, "language preference");
        await ui.next();
        await check(ui, to, query);
        await ui.screenshot(`manual-${to}`);
    } finally {
        await ui.ev("delete window.sampleBoard");
    }
    await ui.click(field("filter-toggle"));
    if (to === "auto") await visibilityRoundTrip(ui);
    await ui.key("Escape");
    await ui.wait(
        `${tasks}?.shadowRoot.activeElement?.id==="board-expand"`,
        "refocused drawer handle",
    );
}

export async function restartSelection(ui, tasks) {
    const boot = Number(process.env.LANGUAGE_BOOT);
    const other = process.env.SYSTEM_LOCALE;
    assert.notEqual(other, process.env.APP_LOCALE);
    const before = boot === 2 ? other : "auto";
    const after = boot === 1 ? other : "auto";
    async function verify(expected) {
        const sample = await ui.ev(`({
            native: document.documentElement.lang,
            storage: localStorage.getItem("codex-enhancer.language"),
            selected: ${group}?.querySelector('[aria-checked=true]')?.dataset.optionId,
            board: ${board}?.querySelector(".board-page")?.lang,
            sidebar: ${tasks}?.shadowRoot?.querySelector(".tasks")?.lang,
            view: ${view}?.ariaLabel
        })`);
        record("language-preference", { boot, ...sample });
        const code = locale(expected);
        assert.deepEqual(sample, {
            native: process.env.APP_LOCALE,
            storage: boot === 1 && expected === "auto" ? null : expected,
            selected: expected,
            board: code,
            sidebar: code,
            view: labels[code][0],
        });
    }
    await openDrawer(ui.client);
    await ui.wait(`${view}?.checkVisibility() && !${view}.disabled`, "View menu");
    await ui.next();
    await verify(before);
    if (before !== after) {
        await choose(ui, `${group}.querySelector('[data-option-id="${after}"]')`);
        await ui.wait(`${group}?.dataset.value==="${after}"`, "saved preference");
        await ui.next();
        await verify(after);
    }
    await ui.screenshot(`launch-${boot}`);
}
