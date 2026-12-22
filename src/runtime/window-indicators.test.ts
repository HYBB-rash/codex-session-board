import assert from "node:assert/strict";
import test from "node:test";
import { withNativeIndicators } from "./window-indicators.js";

const loaded = {
    Biv6: { id: "Biv6", exports: { hO: "row", af: "summary", s: "host" } },
    Ioto: { id: "Ioto", exports: { I: "unread", S: "side" } },
};
const main = {
    id: "root",
    status: { type: "idle" },
    turns: [],
    nativeIndicators: { hasSideChatError: true },
};
const correct = { conversationId: main.id, hostId: "local", hasUnreadTurn: false };

function inspect(values: Record<string, unknown>, modules = loaded, hosts = ["local"]) {
    const scope = {
        get(atom: unknown, key: object | string) {
            if (atom === "unread")
                assert.deepEqual(key, { conversationId: main.id, fallbackRootUnread: false });
            return values[String(atom)];
        },
    };
    const result = withNativeIndicators(modules, scope, hosts, "local", "thread/read", {
        thread: main,
    });
    const { thread } = result as { thread: typeof main };
    assert.deepEqual(thread.status, main.status);
    assert.deepEqual(thread.turns, []);
    return thread.nativeIndicators;
}

test("native aggregate can report only a side chat unread or failed without blocking the main turn", () => {
    const flags = {
        row: { summary: correct },
        host: "local",
        unread: { hasUnread: true },
        side: { error: true },
    };
    assert.deepEqual(inspect(flags), { hasUnreadTurn: true, hasSideChatError: true });
    assert.deepEqual(inspect({ ...flags, side: null, unread: { hasUnread: false } }), {
        hasUnreadTurn: false,
        hasSideChatError: false,
    });
});

test("a cold catalog may supply unread without a loaded main turn or a stop marker", () => {
    const scope = {
        get: (key: unknown) =>
            key === "summary" ? { ...correct, hasUnreadTurn: true } : undefined,
    };
    const raw = { data: [main], nextCursor: "cursor" };
    assert.deepEqual(
        withNativeIndicators({ Biv6: loaded.Biv6 }, scope, ["local"], "local", "thread/list", raw),
        {
            data: [{ ...main, nativeIndicators: { hasUnreadTurn: true } }],
            nextCursor: "cursor",
        },
    );
    assert.equal(
        withNativeIndicators(loaded, scope, ["local"], "local", "thread/turns/list", raw),
        raw,
    );
});

test("ambiguous scoped summaries and missing selectors cannot supply an indicator", () => {
    const valid = { summary: correct, side: { error: true } };
    assert.equal(inspect({ ...valid, host: "remote-ssh:other" }), undefined);
    assert.equal(inspect({ ...valid, summary: { ...correct, hostId: "other" } }), undefined);
    assert.equal(
        inspect({ ...valid, summary: { ...correct, conversationId: "different" } }),
        undefined,
    );
    assert.equal(inspect(valid, loaded, ["local", "remote-ssh:another"]), undefined);
    assert.equal(inspect(valid, { ...loaded, Biv6: { ...loaded.Biv6, id: "wrong" } }), undefined);
    assert.equal(
        inspect({
            get summary() {
                throw new Error("unavailable");
            },
        }),
        undefined,
    );
    assert.deepEqual(main.nativeIndicators, { hasSideChatError: true });
});
