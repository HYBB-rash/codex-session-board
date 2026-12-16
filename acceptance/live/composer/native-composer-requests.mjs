import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { modelSeen, until } from "./native-composer-cdp.mjs";
import { assertFirstTurn, assertUnsent } from "./native-composer-proof.mjs";
import { call, evaluate } from "./native-composer-ui.mjs";

const { windowRpc } = createRequire(import.meta.url)("./dist/runtime/window-rpc.js");
const desktopLog = () => readFile("logs/desktop.log", "utf8");

async function nativeReader() {
    const hosts = await call(windowRpc);
    const local = hosts.find(({ hostId }) => hostId === "local");
    assert.ok(local?.client);
    return (method, params) => call(windowRpc, { ...local, method, params, timeoutMs: 8000 });
}

async function verifiedDraft(read, cwd, threadId) {
    assert.ok(cwd);
    for (const archived of [true, false]) {
        const result = await read("thread/list", { limit: 20, archived });
        assert.equal(result.nextCursor, null);
        assert.deepEqual(
            result.data.map(({ id }) => id),
            !archived && threadId ? [threadId] : [],
        );
    }
    const loaded = await read("thread/loaded/list", { limit: 20 });
    assert.equal(loaded.nextCursor, null);
    let draft;
    for (const id of loaded.data) {
        if (id === threadId) continue;
        const { thread } = await read("thread/read", { threadId: id, includeTurns: false });
        if (thread.ephemeral) continue;
        assert.equal(draft, undefined);
        assert.equal(thread.id, id);
        assert.equal(thread.ephemeral, false);
        assert.equal(thread.cwd, cwd);
        await assert.rejects(
            read("thread/turns/list", {
                threadId: id,
                limit: 1,
                itemsView: "full",
                sortDirection: "desc",
                cursor: null,
            }),
            /not materialized yet.*before first user message/,
        );
        await assert.rejects(stat(thread.path), { code: "ENOENT" });
        draft = id;
    }
    return draft;
}

export async function unsent(project) {
    const log = await desktopLog();
    const draft = project && (await verifiedDraft(await nativeReader(), project));
    assertUnsent(modelSeen, log, draft);
}

export async function readFirstTurn(marker, project, attachments) {
    await until(
        () => evaluate(`document.body.innerText.includes("isolated echo")`),
        "native reply",
    );
    const threadId = await until(
        () =>
            evaluate(
                `document.querySelector('[data-app-shell-active-page="true"] [data-app-action-timeline-scroll] [data-above-composer-conversation-id]')?.getAttribute('data-above-composer-conversation-id')`,
            ),
        "native conversation identity",
    );
    const read = await nativeReader();
    const { thread } = await read("thread/read", { threadId, includeTurns: false });
    const history = await until(async () => {
        const result = await read("thread/turns/list", {
            threadId,
            limit: 10,
            itemsView: "full",
            sortDirection: "desc",
            cursor: null,
        });
        return result.data[0]?.status === "completed" && result;
    }, "native completed turn");
    const draft = await verifiedDraft(read, project ?? thread.cwd, threadId);
    return assertFirstTurn({
        marker,
        threadId,
        thread,
        history,
        requests: modelSeen,
        desktopLog: await desktopLog(),
        draft,
        attachments,
    });
}
