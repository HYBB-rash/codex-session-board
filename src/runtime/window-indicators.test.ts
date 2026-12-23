import assert from "node:assert/strict";
import test from "node:test";
import { bindIndicatorChanges, withNativeIndicators } from "./window-indicators.js";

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

test("remapped indicators require the cached module to own its new identity", () => {
    const modules = {
        qFGj: { ...loaded.Biv6, id: "qFGj" },
        lYCk: { ...loaded.Ioto, id: "lYCk" },
    };
    const rows: Record<string, unknown> = {
        row: { summary: correct },
        host: "local",
        unread: { hasUnread: true },
        side: { error: true },
    };
    function read() {
        return withNativeIndicators(
            modules,
            { get: (atom) => rows[String(atom)] },
            ["local"],
            "local",
            "thread/read",
            { thread: main },
            undefined,
            { Biv6: "qFGj", Ioto: "lYCk" },
        ) as { thread: typeof main };
    }
    assert.deepEqual(read().thread.nativeIndicators, {
        hasUnreadTurn: true,
        hasSideChatError: true,
    });
    modules.lYCk.id = "Ioto";
    assert.deepEqual(read().thread.nativeIndicators, { hasUnreadTurn: false });
    modules.qFGj.id = "Biv6";
    assert.equal(read().thread.nativeIndicators, undefined);
});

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

test("a closing side chat requests one read and discards a retired window's callback", async (context) => {
    const page = new EventTarget();
    const old = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { configurable: true, value: page });
    context.after(() => {
        if (old) Object.defineProperty(globalThis, "window", old);
        else Reflect.deleteProperty(globalThis, "window");
    });
    const observed: string[] = [];
    page.addEventListener("codex-enhancer:side-indicator", (event) =>
        observed.push((event as CustomEvent<string>).detail),
    );
    const changes = new Set<() => void>();
    let side: { error: boolean } | null | undefined = { error: true };
    const scope = {
        get: (atom: unknown) => (atom === "side" ? side : atom === "summary" ? correct : undefined),
        watch(update: (reader: { get(atom: unknown): unknown }) => void) {
            const wake = () => update(scope);
            changes.add(wake);
            wake();
            return () => {
                changes.delete(wake);
            };
        },
    };
    const source = new AbortController();
    const apply = () =>
        withNativeIndicators(
            loaded,
            scope,
            ["local"],
            "local",
            "thread/read",
            { thread: main },
            window.__codexEnhancerSideErrors?.watch,
        );
    bindIndicatorChanges("first", source.signal, scope, loaded);
    const previousWatch = window.__codexEnhancerSideErrors?.watch;
    apply();
    apply();
    assert.equal(changes.size, 1);
    side = undefined;
    for (const wake of changes) wake();
    await Promise.resolve();
    assert.deepEqual(observed, []);
    side = null;
    for (const wake of changes) {
        wake();
        wake();
    }
    await Promise.resolve();
    assert.deepEqual(observed, [main.id]);
    assert.equal(changes.size, 0);
    side = { error: true };
    apply();
    side = { error: false };
    for (const wake of changes) wake();
    bindIndicatorChanges("replacement", source.signal, scope, loaded);
    previousWatch?.("retired");
    await Promise.resolve();
    assert.deepEqual(observed, [main.id]);
    assert.equal(changes.size, 0);
    side = { error: true };
    apply();
    assert.equal(changes.size, 1);
    bindIndicatorChanges("missing", source.signal, scope, {
        ...loaded,
        Ioto: { ...loaded.Ioto, id: "other" },
    });
    apply();
    assert.equal(changes.size, 0);
    bindIndicatorChanges(
        "unavailable",
        source.signal,
        {
            ...scope,
            watch() {
                throw new Error("detached");
            },
        },
        loaded,
    );
    assert.deepEqual(apply(), {
        thread: { ...main, nativeIndicators: { hasSideChatError: true, hasUnreadTurn: false } },
    });
    bindIndicatorChanges("current", source.signal, scope, loaded);
    apply();
    assert.equal(changes.size, 1);
    source.abort();
    assert.equal(changes.size, 0);
    assert.equal(window.__codexEnhancerSideErrors, undefined);
});
