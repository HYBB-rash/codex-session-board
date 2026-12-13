import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
    connect,
    mark,
    openDrawer,
    openNativeWindow,
    seedIdentity,
    targets,
    until,
} from "./native-composer-cdp.mjs";

const task = "[data-codex-enhancer-tasks]";
const owner = "data-codex-enhancer-main-watch";
const style = "[data-codex-enhancer-task-style]";
const launcher = "[data-codex-enhancer-product-mode]";
const routeOwner = "data-codex-enhancer-workspace-watch";
const navReady = "data-codex-enhancer-workspace-navigation";
const expected = {
    tasks: 1,
    styles: 1,
    launchers: 1,
    watch: true,
    routeWatches: 0,
    commands: 1,
    escapeBoundary: false,
};
const released = {
    tasks: 0,
    styles: 0,
    launchers: 0,
    watch: false,
    routeWatches: 0,
    commands: 0,
    escapeBoundary: false,
    retiredBoard: true,
};

function resources({ task, owner, style, launcher, routeOwner }) {
    return {
        tasks: document.querySelectorAll(task).length,
        styles: document.querySelectorAll(style).length,
        launchers: document.querySelectorAll(launcher).length,
        watch: Boolean(document.querySelector(`[${owner}]`)),
        routeWatches: document.querySelectorAll(`[${routeOwner}]`).length,
        commands: document.querySelectorAll("[data-codex-enhancer-commands]").length,
        escapeBoundary: document.documentElement.hasAttribute("data-codex-escape-boundary"),
    };
}
const selectors = { task, owner, style, launcher, routeOwner };
const inspect = (client) => client.call(resources, selectors);

async function ready(client) {
    await until(
        async () => {
            const counts = await inspect(client);
            if (JSON.stringify(counts) === JSON.stringify(expected)) return counts;
        },
        "one task surface, style, launcher and watch in the real window",
        30000,
    );
    assert.deepEqual(await inspect(client), expected);
}

async function visibility(client) {
    const xdo = promisify(execFile);
    await client.send("Page.bringToFront");
    const { stdout } = await xdo("xdotool", ["getactivewindow"], { timeout: 5000 });
    const windowId = stdout.trim();
    await client.evaluate(`void (window.__liveVisibleSidebar = document.querySelector('${task}'))`);
    await xdo("xdotool", ["windowminimize", windowId], { timeout: 5000 });
    await until(
        () => client.evaluate(`document.visibilityState === 'hidden'`),
        "minimized native window",
    );
    await xdo("xdotool", ["windowactivate", "--sync", windowId], { timeout: 5000 });
    await until(
        () => client.evaluate(`document.visibilityState === 'visible'`),
        "restored native window",
    );
    assert.equal(
        await client.evaluate(`window.__liveVisibleSidebar === document.querySelector('${task}')`),
        true,
    );
    assert.deepEqual(await inspect(client), expected);
    mark("native-window-visibility", {
        hidden: true,
        shown: true,
        sameTaskNode: true,
        ...expected,
    });
}

async function pagehideReceipt(client) {
    const binding = "__sidebarLivePagehide";
    const receipts = [];
    const stopListening = client.onEvent((method, params) => {
        if (method === "Runtime.bindingCalled" && params.name === binding)
            receipts.push(JSON.parse(params.payload));
    });
    await client.send("Runtime.enable");
    await client.send("Runtime.addBinding", { name: binding });
    await client.evaluate(`(() => {
        const previous = document.querySelector('${task}');
        const panel = document.querySelector('[${routeOwner}]');
        window.addEventListener('pagehide', () => {
            const counts = (${resources})(${JSON.stringify(selectors)});
            window.${binding}(JSON.stringify({ ...counts, watch: previous.hasAttribute('${owner}'), retiredBoard: !panel || (!panel.isConnected && !panel.hasAttribute('${routeOwner}')) }));
        }, { once: true });
    })()`);
    return {
        async received() {
            try {
                const counts = await until(
                    () => receipts[0],
                    "old window pagehide cleanup receipt",
                    8000,
                );
                assert.deepEqual(counts, released);
                return counts;
            } finally {
                stopListening();
            }
        },
    };
}

async function reloadWindow(client) {
    const key = "sidebar-acceptance-reload";
    await client.evaluate(`(() => {
        const previous = document.querySelector('${task}');
        const panel = document.querySelector('[${routeOwner}]');
        sessionStorage.removeItem('${key}');
        window.addEventListener('pagehide', () => {
            const counts = (${resources})(${JSON.stringify(selectors)});
            sessionStorage.setItem('${key}', JSON.stringify({ ...counts, watch: previous.hasAttribute('${owner}'), retiredBoard: !panel || (!panel.isConnected && !panel.hasAttribute('${routeOwner}')) }));
        }, { once: true });
    })()`);
    await client.send("Page.reload");
    await ready(client);
    const counts = await client.evaluate(`JSON.parse(sessionStorage.getItem('${key}'))`);
    assert.deepEqual(counts, released);
    return counts;
}

async function openWindow(client, excluded) {
    await client.call(openNativeWindow);
    return await until(
        async () => (await targets()).find(({ id }) => !excluded.includes(id)),
        "another actual Desktop window",
        30000,
    );
}

async function armNavigation(client) {
    if (process.env.NAVIGATION_LIVE !== "1") return;
    await openDrawer(client);
    await until(
        () => client.evaluate(`!!document.querySelector('[${routeOwner}][${navReady}]')`),
        "active workspace watch before closing window",
    );
}

export async function windowLifecycle(primary, firstId) {
    await ready(primary);
    await visibility(primary);
    const secondTarget = await openWindow(primary, [firstId]);
    const second = connect(secondTarget);
    try {
        await seedIdentity(second);
        await ready(second);
        await armNavigation(second);
        const cleanup = await pagehideReceipt(second);
        await second.send("Page.close");
        await until(
            async () => !(await targets()).some(({ id }) => id === secondTarget.id),
            "actual second window closed",
        );
        const counts = await cleanup.received();
        assert.deepEqual(await inspect(primary), expected);
        mark("native-window-closed", { target: secondTarget.id, cleanup: counts });
    } finally {
        second.close();
    }
    const reopenedTarget = await openWindow(primary, [firstId, secondTarget.id]);
    const reopened = connect(reopenedTarget);
    try {
        await seedIdentity(reopened);
        await ready(reopened);
        await armNavigation(reopened);
        const counts = await reloadWindow(reopened);
        assert.deepEqual(await inspect(primary), expected);
        mark("native-window-reopened-and-reloaded", {
            target: reopenedTarget.id,
            cleanup: counts,
            mounted: expected,
        });
    } finally {
        reopened.close();
    }
}
