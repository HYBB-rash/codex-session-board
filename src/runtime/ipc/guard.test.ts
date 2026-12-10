import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { handleBoardRequest } from "./guard.js";

test("a request remains tied to its original document across native evaluations", async () => {
    const sender = new EventEmitter();
    let reply!: (value: string) => void;
    const pending = new Promise<string>((resolve) => {
        reply = resolve;
    });
    const evaluated: string[] = [];
    const frame = {
        url: "app://-/index.html",
        parent: null,
        async executeJavaScript(script: string) {
            evaluated.push(script);
            return script === "pending" ? pending : script;
        },
    };
    const event = { sender, senderFrame: frame } as unknown as IpcMainInvokeEvent;
    let invoke!: (event: IpcMainInvokeEvent) => unknown;
    const ipc = {
        handle(_channel: string, listener: typeof invoke) {
            invoke = listener;
        },
    } as unknown as IpcMain;

    let old!: (script: string) => Promise<unknown>;
    handleBoardRequest(ipc, "fixture", ({ execute }) => {
        old = execute;
        return execute("pending");
    });
    const first = Promise.resolve(invoke(event));
    assert.deepEqual(evaluated, ["pending"]);
    sender.emit("did-navigate");
    reply("late result");
    await assert.rejects(first, /enhancer IPC rejected/);
    await assert.rejects(old("retired request"), /enhancer IPC rejected/);

    handleBoardRequest(ipc, "fixture", ({ execute }) => execute("current request"));
    assert.equal(await invoke(event), "current request");
    assert.deepEqual(evaluated, ["pending", "current request"]);
    assert.equal(sender.listenerCount("did-navigate"), 1);
});
