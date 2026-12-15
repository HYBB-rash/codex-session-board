import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { boardStorageChannels } from "../../dist/runtime/board/authority/storage.js";
import { windowArchive } from "../../dist/runtime/window-archive.js";
import { windowRpc } from "../../dist/runtime/window-rpc.js";
import { boardLab, totals } from "../history/board.mjs";
import {
    connect,
    model,
    modelSeen,
    seedIdentity,
    seedWindowPlatform,
    targets,
    until,
} from "./composer/native-composer-cdp.mjs";

const app = connect(await until(async () => (await targets())[0], "renderer"));
const call = (request) =>
    app.evaluate(
        `(${windowRpc.toString()})(${JSON.stringify(request)},undefined,undefined,${windowArchive.toString()})`,
    );
async function probe() {
    const owner = await seedIdentity(app);
    await seedWindowPlatform(app);
    const host = await until(
        async () => (await call()).find((c) => c.hostId === "local"),
        "native host",
    );
    const rpc = (method, params) => call({ ...host, method, params, timeoutMs: 5000 });
    const [{ id: threadId }] = (
        await rpc("thread/list", { sourceKinds: ["exec"], limit: 1, archived: false })
    ).data;
    assert.equal(
        threadId,
        await readFile(resolve(process.env.HOME, "isolated-index/thread"), "utf8"),
    );
    const read = async () => {
        const { thread, readState } = await rpc("thread/read", { threadId, includeTurns: false });
        const loaded = await rpc("thread/loaded/list", { limit: 100 });
        assert.equal(loaded.data.includes(threadId), false);
        assert.equal(thread.status.type, "notLoaded");
        assert.ok(thread.path.startsWith(`${process.env.CODEX_HOME}/sessions/`));
        return {
            readState,
            updated: thread.updatedAt,
            recent: thread.recencyAt,
            hash: createHash("sha256")
                .update(await readFile(thread.path))
                .digest("hex"),
            mtime: (await stat(thread.path)).mtimeMs,
        };
    };
    const turns = async () =>
        (
            await rpc("thread/turns/list", {
                threadId,
                itemsView: "summary",
                limit: 2,
                sortDirection: "desc",
            })
        ).data;
    assert.equal((await turns()).length, 0);
    const before = await read();
    const indexGate = boardStorageChannels(resolve(process.env.HOME, "board"), "official").get(
        "codex-enhancer:history-index",
    );
    assert.ok(indexGate);
    const lab = boardLab({
        rpc,
        indexGate,
        nativeArchive: (operation) => call({ ...operation, ...host, ...owner, kind: "archive" }),
    });
    Object.assign(lab.account, owner);
    await lab.service.refresh();
    const [card] = lab.service.snapshot().sessions;
    const requests = totals(lab.calls);
    assert.equal(
        card?.state,
        "review",
        JSON.stringify({
            requests,
            issues: lab.service.snapshot().recoveringSessions.map((c) => c.reason),
        }),
    );
    assert.equal(card.threadId, threadId);
    assert.ok(card.canDefer && card.canArchive);
    assert.equal(requests.repair, 1);
    assert.deepEqual(before, await read());
    assert.equal((await turns()).length, 1);
    assert.equal(modelSeen.length, 0);
    const {
        id,
        version,
        inputVersion,
        sectionVersion,
        updatedAt,
        archiveInputKey: inputKey,
        archiveTurnId: turnId,
    } = card;
    const { item } = await lab.service.archiveBesideBoard(
        {
            id,
            version,
            inputVersion,
            sectionVersion,
            updatedAt,
            inputKey,
            turnId,
            attemptId: crypto.randomUUID(),
        },
        "board",
    );
    assert.equal(item.status, "archived");
    assert.ok(
        (await rpc("thread/list", { archived: true, sourceKinds: ["exec"] })).data.some(
            (t) => t.id === id,
        ),
    );
    console.log(
        JSON.stringify({
            local: "native-history",
            requests,
            turns: 1,
            state: card.state,
            readState: !!before.readState,
            unchanged: true,
            modelRequests: modelSeen.length,
            archived: true,
        }),
    );
}
try {
    await probe();
} finally {
    app.close();
    model.close();
    model.closeAllConnections();
}
