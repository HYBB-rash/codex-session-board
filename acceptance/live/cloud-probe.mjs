import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { desktopWorldSource } from "../../dist/extensions/desktop/world-source.js";
import { linuxProcess } from "../../dist/installer/official/linux-process.js";
import { connect, model, seedIdentity, targets, until } from "./composer/native-composer-cdp.mjs";

function registerWindow() {
    const pid = Number(process.env.APP_PID);
    const { binary, group, created } = linuxProcess(pid);
    const directory = join(process.env.XDG_DATA_HOME, "codex-enhancer/official/state/official");
    mkdirSync(directory, { recursive: true });
    const receipt = {
        appDir: "/usr/lib/chatgpt",
        binary,
        group,
        created,
        pid,
        dataDir: process.env.CODEX_ELECTRON_USER_DATA_PATH,
        startedAt: new Date().toISOString(),
    };
    writeFileSync(join(directory, "launch.json"), JSON.stringify(receipt), { flag: "wx" });
}

function probe() {
    return JSON.parse(
        execFileSync(process.execPath, ["dist/bin/codex-enhancer.js", "official", "probe"], {
            encoding: "utf8",
            timeout: 30000,
        }),
    );
}

async function inspectWindow() {
    const entry = document.querySelector('script[type=module][src*="/assets/348410."]');
    const loader = (await import(entry.src)).__webpack_require__;
    const scope = loader("iDH4").lv().scope;
    const catalog = loader("GaA7").appServices.localThreadCatalog;
    const page = await catalog.readPage({
        hostId: "local",
        limit: 100,
        sortKey: "updated_at",
        sourceHistory: false,
    });
    const cache = scope.queryClient.getQueryCache();
    const fetches = [];
    const stop = cache.subscribe((event) => {
        const key = event.query?.queryKey?.[0];
        if (event.action?.type === "fetch" && typeof key === "string" && key.startsWith("chatgpt-"))
            fetches.push(key);
    });
    window.cloudProbeFixture = { client: scope.queryClient, fetches, stop };
    return { localPage: Array.isArray(page.entries), cursor: "nextCursor" in page };
}

function seedCache(accountId) {
    const { client } = window.cloudProbeFixture;
    const id = "00000000-0000-4000-8000-000000000004";
    const page = { items: [{ id }], offset: 0, limit: 20, total: 21 };
    client.setQueryData(["chatgpt-archived-conversations", 20, true, accountId], {
        pages: [{ page, nextOffset: 20 }],
        pageParams: [0],
    });
    client.setQueryData(["chatgpt-project-conversations", "g-p-one", 50, "project"], {
        pages: [{ items: [{ id }], cursor: null }],
        pageParams: [null],
    });
    client.setQueryData(["chatgpt-conversations", "tpp", 20, true, false], {
        pages: [page],
        pageParams: [0],
    });
}

async function run(client) {
    const account = await seedIdentity(client);
    const local = await client.call(inspectWindow);
    assert.deepEqual(local, { localPage: true, cursor: true });
    const cold = probe();
    assert.equal(cold.directory.state, "not-attached");
    assert.equal(cold.cache.work.queries, 1);
    assert.equal(cold.cache.chat.queries, 1);
    assert.equal(cold.cache.archive.queries, 0);
    assert.equal(cold.cache.chat.pending, 1);
    assert.equal(cold.cache.work.pending, 1);
    assert.equal(cold.cache.projects.pending, 1);
    assert.equal(cold.cache.observable, true);
    await client.call(seedCache, account.accountId);
    const warm = probe();
    assert.equal(warm.cloudCoverage, "unknown");
    assert.equal(warm.cache.archive.rows, 1);
    assert.equal(warm.cache.work.more, 1);
    assert.equal(warm.cache.projectThreads.rows, 1);
    const fetches = await client.evaluate(
        "window.cloudProbeFixture.stop(); window.cloudProbeFixture.fetches",
    );
    assert.deepEqual(fetches, []);
    await client.evaluate("window.restoreAcceptanceAccount()");
    const oldRequest = desktopWorldSource({ kind: "cloud", action: "client-probe", ...account });
    await assert.rejects(client.evaluate(oldRequest), /account retired|sign-in is required/i);
    console.log(JSON.stringify({ local, cold, warm, fetches, retiredRejected: true }));
}

registerWindow();
const client = connect(await until(async () => (await targets())[0], "app"));
try {
    await run(client);
} finally {
    client.close();
    model.close();
}
