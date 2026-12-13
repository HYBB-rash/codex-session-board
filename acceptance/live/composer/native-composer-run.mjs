import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { mark, modelSeen, until } from "./native-composer-cdp.mjs";
import { button, editor, evaluate, focus, type } from "./native-composer-ui.mjs";

export async function ordinarySend() {
    await until(
        async () => {
            await button("Skip");
            return evaluate('!!document.querySelector("[data-app-shell-workspace]")');
        },
        "native shell",
        30000,
    );
    const sendButton = `[...document.querySelectorAll('button[aria-label="Send"]')].find(x=>x.checkVisibility())`;
    await until(() => evaluate(`Boolean(${editor} && ${sendButton})`), "ordinary composer");
    const ordinary = "ordinary native send to isolated model";
    await focus();
    await type(ordinary);
    await until(
        () => evaluate(`Boolean(${sendButton} && !${sendButton}.disabled)`),
        "ordinary send enabled",
    );
    await evaluate(`${sendButton}.click()`);
    await until(
        () => modelSeen.some((x) => JSON.stringify(x.input).includes(ordinary)),
        "ordinary reaches real App Server and loopback model",
    ).catch(async (error) => {
        mark("ordinary-diagnostic", {
            body: await evaluate("document.body.innerText"),
            calls: modelSeen.length,
            wire: (await readFile("logs/desktop.log", "utf8"))
                .split("\n")
                .filter((x) => x.includes("thread/start") || x.includes("turn/start"))
                .slice(-20),
        });
        throw error;
    });
    const starts = await until(async () => {
        const logs = (await readFile("logs/desktop.log", "utf8")).split("\n");
        const result = Object.fromEntries(
            ["thread/start", "turn/start"].map((method) => [
                method,
                logs.filter(
                    (line) =>
                        line.startsWith("[AppServerConnection] response_routed") &&
                        line.includes(`method=${method} `) &&
                        line.includes("errorCode=null"),
                ).length,
            ]),
        );
        return result["turn/start"] === 1 && result;
    }, "real successful native thread and turn start");
    assert.deepEqual(starts, { "thread/start": 1, "turn/start": 1 });
    mark("ordinary-delivered", {
        nativeRequests: starts,
        inputMatches: true,
        modelCalls: modelSeen.length,
    });
}
