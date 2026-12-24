import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { setTimeout as wait } from "node:timers/promises";
import { captureWindow, openDrawer, until } from "./native-composer-cdp.mjs";
import { withPeerAppServer } from "./native-peer.mjs";

async function sampleSessions() {
    return withPeerAppServer(async ({ request, completeTurn }) => {
        const ids = [];
        for (const name of ["回访", "Review 项目配置与下一轮验收安排", "回访"]) {
            const { thread } = await request("thread/start", { cwd: process.cwd() });
            await completeTurn(thread.id, name);
            await request("thread/name/set", { threadId: thread.id, name });
            ids.push(thread.id);
        }
        return ids;
    });
}

function measure(id) {
    const root = document.querySelector("[data-codex-enhancer-tasks]")?.shadowRoot;
    const title = root?.querySelector(`[data-task-id="${id}"]`);
    const row = title?.closest(".task-row");
    const archive = row?.querySelector(".task-archive");
    if (!archive) return;
    const info = row.querySelector(".task-info");
    const rect = (element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x, y, width, height };
    };
    const hits = (element) => {
        const { x, y, width, height } = rect(element);
        return Array.from({ length: width }, (_, i) =>
            element.contains(root.elementFromPoint(x + i + 0.5, y + height / 2)),
        ).filter(Boolean).length;
    };
    const tip = root.querySelector("[role=tooltip]:popover-open");
    return {
        row: rect(row),
        title: rect(title.querySelector(".task-title-text")),
        buttons: row.querySelectorAll(".task-action").length,
        info: rect(info),
        archive: rect(archive),
        alpha: Number(getComputedStyle(archive).opacity),
        hits: hits(archive),
        infoHits: hits(info),
        tip: tip && { x: rect(tip).x, host: tip.querySelector(".task-meta").dataset.host },
        edge: root.host.closest("aside").getBoundingClientRect().right,
    };
}

async function hover(client, id) {
    const read = () => client.call(measure, id);
    const before = await until(read, "eligible sidebar target");
    assert.equal(before.hits, 0);
    assert.equal(before.infoHits, 0);
    await client.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: before.title.x + 10,
        y: before.title.y + 10,
    });
    const {
        info: { x, y },
    } = await until(async () => {
        const current = await read();
        return current?.infoHits === 20 && current;
    }, "sidebar quick actions");
    await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + 10, y: y + 10 });
    const after = await until(async () => {
        const current = await read();
        return current?.tip && current;
    }, "sidebar tooltip");
    assert.deepEqual(after.row, before.row);
    assert.ok(after.title.x > after.row.x);
    assert.equal(after.title.x, before.title.x);
    assert.equal(before.title.width - after.title.width, 26 * after.buttons);
    assert.equal(after.row.height, 32);
    assert.equal(after.hits, 20);
    assert.equal(after.infoHits, 20);
    assert.equal(after.info.x - after.archive.x - after.archive.width, 6);
    assert.ok(after.tip.x >= after.edge);
    assert.equal(after.tip.host, "local");
    return after;
}

async function archive(client, id, root) {
    const {
        archive: { x, y },
    } = await hover(client, id);
    const point = { x: x + 10, y: y + 10 };
    await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
    await wait(150);
    const row = `${root}.querySelector('[data-task-id="${id}"]')`;
    await client.evaluate(`(()=>{
        window.pendingInList=false;
        const observer=new MutationObserver(()=>{
            const title=${row};
            if(!title)observer.disconnect();
            else if(title.parentElement.querySelector('.task-progress')?.textContent==='归档中')window.pendingInList=true;
        });
        observer.observe(${root},{childList:true,subtree:true});
    })()`);
    async function click(clickCount) {
        for (const type of ["mousePressed", "mouseReleased"])
            await client.send("Input.dispatchMouseEvent", {
                ...point,
                type,
                button: "left",
                clickCount,
            });
    }
    await click(1);
    await click(2);
    await until(() => client.evaluate(`!${row}`), "confirmed archive left sidebar");
    assert.equal(await client.evaluate("window.pendingInList"), true);
    await wait(250);
    await click(1);
    await wait(350);
    await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 540, y: 150 });
    await wait(200);
}

export async function verifySidebarArchive(
    client,
    { taskRoot, boardRoot, editor, sendOrdinary, visibleThread },
) {
    const { connectBoard } = createRequire(import.meta.url)("./dist/compat/client.js");
    const { request } = await connectBoard("state/session-board");
    const [first, other, third] = await sampleSessions();
    const current = await sendOrdinary(client, "Archive active session from sidebar");
    await request("/api/refresh", {});
    await until(() => client.call(measure, other), "test sessions ready");
    await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 520, y: 200 });
    await wait(350);
    assert.equal(await client.evaluate(`!!${boardRoot}`), false);
    await captureWindow(client, "sidebar-archive-rest");
    await client.evaluate(`${editor}.focus()`);
    const draft = "sidebar archive unsent draft";
    await client.send("Input.insertText", { text: draft });
    await archive(client, other, taskRoot);
    assert.equal(await visibleThread(client), current);
    assert.equal(await client.evaluate(`${editor}.textContent`), draft);
    await openDrawer(client);
    await client.evaluate(`${boardRoot}.getElementById('board-collapse').click()`);
    await wait(500);
    await archive(client, current, taskRoot);
    await until(async () => !(await visibleThread(client)), "native return after current archive");
    const { sessions, archivedSessions } = await request("/api/sessions");
    const ids = (rows) => rows.map((card) => card.id).sort();
    assert.deepEqual(ids(sessions.filter((card) => !card.archived)), [first, third].sort());
    assert.deepEqual(ids(archivedSessions), [other, current].sort());
    const calls = (await readFile("logs/desktop.log", "utf8"))
        .split("\n")
        .filter((line) => line.includes("method=thread/archive "));
    assert.equal(calls.length, 2);
    await openDrawer(client);
    await client.evaluate(`${boardRoot}.getElementById('archive-history-open').click()`);
    await until(
        () => client.evaluate(`${boardRoot}.querySelectorAll('[data-archive-id]').length===2`),
        "both confirmed in history",
    );
    return {
        current,
        other,
        active: ids(sessions.filter((card) => !card.archived)),
        archived: ids(archivedSessions),
        calls: calls.length,
    };
}
