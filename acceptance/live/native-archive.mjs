import assert from "node:assert/strict";
import { windowArchive } from "../../dist/runtime/window-archive.js";
import { windowRpc } from "../../dist/runtime/window-rpc.js";
import {
    connect,
    holdModelResponse,
    model,
    seedIdentity,
    targets,
    until,
} from "./composer/native-composer-cdp.mjs";

const app = connect(await until(async () => (await targets())[0], "renderer"));
const call = (request) =>
    app.evaluate(
        `(${windowRpc.toString()})(${JSON.stringify(request)},undefined,undefined,${windowArchive.toString()})`,
    );
try {
    const owner = await seedIdentity(app);
    const host = await until(
        async () => (await call()).find((row) => row.hostId === "local"),
        "local connection",
    );
    const rpc = (method, params) => call({ ...host, method, params, timeoutMs: 10000 });
    for (const active of [false, true]) {
        const {
            thread: { id: threadId },
        } = await rpc("thread/start", { cwd: process.env.HOME });
        const prompt = `archive-test-${crypto.randomUUID()}`;
        if (active) holdModelResponse(prompt);
        await rpc("turn/start", { threadId, input: [{ type: "text", text: prompt }] });
        const read = async () =>
            (await rpc("thread/read", { threadId, includeTurns: true })).thread;
        await until(
            async () =>
                (await read()).turns.at(-1)?.status === (active ? "inProgress" : "completed"),
            "dedicated turn",
        );
        const listed = async (archived) =>
            (await rpc("thread/list", { archived, limit: 100 })).data.some(
                (t) => t.id === threadId,
            );
        assert(await listed(false));
        const action = (options) =>
            call({ ...owner, ...host, kind: "archive", threadId, ...options });
        async function confirm(cancel) {
            const response = action({ action: "prepare", active, interactive: true });
            if (active) {
                const button = "[data-archive-confirm-button]";
                await until(
                    () => app.evaluate(`!!document.querySelector('${button}')`),
                    "native archive confirmation",
                );
                await app.evaluate(
                    `document.querySelector('${button}')${cancel ? ".form.querySelector('button[type=button]')" : ""}.click()`,
                );
            }
            return response;
        }
        if (active) {
            assert.equal(
                (await action({ action: "prepare", active, interactive: false })).status,
                "rejected",
            );
            assert.equal((await confirm(true)).status, "rejected");
            assert(await listed(false));
            assert.equal((await read()).turns.at(-1).status, "inProgress");
        }
        const approved = await confirm(false);
        assert.equal(approved.status, "approved", JSON.stringify(approved));
        const result = await action({
            action: "archive",
            approved: approved.impact,
            active,
            sideChat: false,
        });
        assert.equal(result.status, "done", JSON.stringify(result));
        await until(() => listed(true), "native archive directory");
        if (active) assert.equal((await action({ action: "restore" })).status, "done");
        else
            await until(
                () =>
                    app.evaluate(`(() => {
            const buttons = [...document.querySelectorAll("button")].filter(b => /^(Undo|撤销)$/.test(b.textContent));
            if (buttons.length !== 1) return false;
            buttons[0].click();
            return true;
        })()`),
                "native Codex undo button",
            );
        await until(() => listed(false), "native active directory");
        console.log(
            JSON.stringify({
                local: "native-codex-archive",
                active,
                approval: approved.impact,
                archived: true,
                restored: true,
                undo: !active,
                status: (await read()).turns.at(-1)?.status,
            }),
        );
    }
} finally {
    app.close();
    model.close();
    model.closeAllConnections();
}
