import assert from "node:assert/strict";
import test from "node:test";
import type { CdpConnection } from "./attach.js";
import { bindDocument } from "./document.js";
import { boardTrace, type PageTrace, pageTrace } from "./trace.js";

function fixture(
    overrides: { frame?: object; context?: object; target?: object; changeLoader?: boolean } = {},
) {
    let notify: Parameters<CdpConnection["onEvent"]>[0] = () => {};
    const url = "app://-/index.html#one";
    const targetInfo = { type: "page", url, targetId: "A", ...overrides.target };
    const frame = { url, id: "main", loaderId: "document", ...overrides.frame };
    const context = {
        id: 7,
        uniqueId: "generation",
        auxData: { isDefault: true, frameId: "main" },
        ...overrides.context,
    };
    const commands: object[] = [];
    let enabled = false;
    const socket: CdpConnection = {
        onEvent(listener) {
            notify = listener;
            return () => {};
        },
        close() {
            notify(null, undefined);
        },
        async call(method, params) {
            if (method === "Runtime.enable") {
                enabled = true;
                notify("Runtime.executionContextCreated", { context });
            }
            if (method === "Target.getTargetInfo") return { result: { targetInfo } };
            if (method === "Page.getFrameTree") {
                const changed = enabled && overrides.changeLoader;
                return {
                    result: {
                        frameTree: { frame: changed ? { ...frame, loaderId: "new" } : frame },
                    },
                };
            }
            if (params) commands.push(params);
            return { result: {} };
        },
    };
    return {
        bind: (trace?: PageTrace) => bindDocument(socket, "A", trace),
        emit: (name: string, params: object) => notify(name, params),
        commands,
    };
}

test("a valid page URL cannot bless another target, iframe, isolated world or replacement loader", async () => {
    for (const override of [
        { target: { targetId: "B" } },
        { target: { type: "worker" } },
        { frame: { parentId: "other" } },
        { frame: { url: "https://example.com" } },
        { context: { uniqueId: "" } },
        { context: { auxData: { isDefault: false, frameId: "main" } } },
        { context: { auxData: { isDefault: true, frameId: "other" } } },
        { changeLoader: true },
    ])
        await assert.rejects(fixture(override).bind());
});

test("only the main world receives bindings, and a document change invalidates in-flight replies", async () => {
    for (const [method, event] of [
        ["Page.frameNavigated", { frame: { id: "replacement" } }],
        ["Page.frameDetached", { frameId: "main" }],
        ["Page.navigatedWithinDocument", { frameId: "main" }],
        ["Runtime.executionContextDestroyed", { executionContextId: 7 }],
        ["Runtime.executionContextsCleared", {}],
        ["Inspector.detached", {}],
    ] as const) {
        const { bind, emit, commands } = fixture();
        const connection = await bind();
        const seen: unknown[] = [];
        connection.onEvent((method) => seen.push(method));
        emit("Runtime.bindingCalled", { executionContextId: 8 });
        emit("Runtime.bindingCalled", { executionContextId: 7 });
        await connection.call("Runtime.addBinding", { name: "bridge" });
        const pending = connection.call("Runtime.evaluate", { expression: "true" });
        emit(method, event);
        await assert.rejects(pending, { reason: "document" });
        await assert.rejects(connection.call("Runtime.evaluate"), { reason: "document" });
        emit("Runtime.bindingCalled", { executionContextId: 7 });
        assert.deepEqual(seen, ["Runtime.bindingCalled", null]);
        assert.deepEqual(commands, [
            { name: "bridge", executionContextId: 7 },
            { expression: "true", uniqueContextId: "generation" },
        ]);
    }
});

test("sidebar diagnostics use the same read and never forward account data or an untrusted stage", async () => {
    const { sidebarContext } = await import("./attach.js");
    const value = { accountId: "private", userId: "private", sections: [] };
    const records: unknown[] = [];
    let calls = 0;
    const connection: CdpConnection = {
        onEvent: () => assert.fail(),
        close: assert.fail,
        async call() {
            const stage = ["fiber", "private", "ready"][calls++];
            return { result: { result: { value: { stage, value } } } };
        },
    };
    const read = () => sidebarContext(connection, (record) => records.push(record));
    await assert.rejects(read(), /fiber/);
    await assert.rejects(read(), /invalid/);
    assert.deepEqual(await read(), value);
    assert.equal(calls, 3);
    assert.deepEqual(records, [
        { stage: "fiber", workspace: true, fiber: false, appScope: null },
        { stage: "invalid", workspace: null, fiber: null, appScope: null },
        { stage: "ready", workspace: true, fiber: true, appScope: true },
    ]);
});

test("navigation retires the bound document without stopping the controller or exposing CDP IDs", async () => {
    const events: { name: string; generation?: string; reason?: string }[] = [];
    const controller = boardTrace("controller", "test", (name, data) =>
        events.push({ name, ...data }),
    );
    const page = pageTrace(controller, "privateTarget", 1);
    const { bind, emit } = fixture({ context: { uniqueId: "privateContext" } });
    const connection = await bind(page);
    emit("Page.navigatedWithinDocument", { frameId: "main", url: "privateRoute" });
    connection.close();
    assert.equal(controller.reason, undefined);
    assert.deepEqual(
        events.map((row) => row.name),
        ["page-attempt", "document-bound", "page-ended"],
    );
    assert.equal(events[2]?.reason, "Page.navigatedWithinDocument");
    assert.equal(events[1]?.generation, events[2]?.generation);
    assert.ok(events[1]?.generation);
    assert.ok(!JSON.stringify(events).includes("private"));
});
