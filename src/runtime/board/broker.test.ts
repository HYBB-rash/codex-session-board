import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { IpcMain } from "electron";
import * as server from "../../compat/server.js";
import { runtimeIssue } from "../../i18n/wire/runtime.js";
import { type BoardRelayRequest, createBoardBroker } from "./broker.js";

const authority = "codex-enhancer:board-authority";
const result = "codex-enhancer:board-result";
const frame = () => ({ url: "app://-/index.html", parent: null });

function windowSender() {
    const requests: BoardRelayRequest[] = [];
    return Object.assign(new EventEmitter(), {
        mainFrame: frame(),
        isDestroyed: () => false,
        send(channel: string, request: BoardRelayRequest) {
            assert.equal(channel, "codex-enhancer:board-relay");
            requests.push(request);
        },
        requests,
    });
}

for (const retirement of ["did-navigate", "render-process-gone"]) {
    test(`a reused window retires its relay requests on ${retirement} without pagehide`, async (context) => {
        let service!: server.BoardServerOptions;
        context.mock.method(
            server,
            "startBoardServer",
            async (options: server.BoardServerOptions) => {
                service = options;
                return { url: "fixture", async close() {} };
            },
        );
        const ipc = Object.assign(new EventEmitter(), { handle() {} });
        const broker = createBoardBroker();
        broker.register(ipc as unknown as IpcMain);
        await broker.listen(() => {});
        const sender = windowSender();
        const old = { sender, senderFrame: sender.mainFrame };
        ipc.emit(authority, old, "account");
        const pending = service.request("/api/sessions");
        const first = sender.requests[0];
        assert.ok(first);
        sender.emit(retirement);
        sender.mainFrame = frame();
        const current = { sender, senderFrame: sender.mainFrame };
        ipc.emit(authority, current, "account");
        const next = service.request("/api/sessions");
        const second = sender.requests[1];
        assert.ok(second);
        ipc.emit(result, old, { id: first.id, value: "old" });
        ipc.emit(result, old, { id: second.id, value: "wrong document" });
        ipc.emit(result, current, { id: second.id, value: "current" });
        ipc.emit(authority, old, undefined);
        await assert.rejects(pending, { message: runtimeIssue.closed });
        assert.equal(await next, "current");
        assert.equal(service.activeAccount?.(), "account");
        for (let i = 0; i < 20; i++) ipc.emit(authority, current, "account");
        assert.equal(sender.listenerCount(retirement), 1);
        sender.emit("destroyed");
        assert.equal(sender.listenerCount(retirement), 0);
        assert.equal(service.activeAccount?.(), undefined);
    });
}
