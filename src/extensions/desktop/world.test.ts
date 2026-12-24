import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { getLocale, readText, setLocale } from "../../i18n/core.js";
import { diagnosticText } from "../../i18n/diagnostics.js";
import { desktopWorldIssue } from "../../i18n/wire/desktopWorld.js";
import { sideChatIssue } from "../../i18n/wire/sideChat.js";
import { parseDesktopCommand } from "./main.js";
import { findAppScope, resolveLocalProjectId, sideChatLinks } from "./world.js";
import { desktopContextSource, desktopWorldSource } from "./world-source.js";

test("the packaged desktop command runs only in the native top-level page", async () => {
    const location = { origin: "app://-", pathname: "/index.html" };
    const window = { top: {} };
    const source = desktopWorldSource({ kind: "context" });
    await assert.rejects(
        runInNewContext(source, { window, location, document: { querySelectorAll: () => [] } }),
        { message: desktopWorldIssue.window },
    );
    const document = { querySelectorAll: () => [] };
    const inspect = () => runInNewContext(desktopContextSource(), { window, location, document });
    assert.equal((await inspect()).stage, "window");
    window.top = window;
    assert.equal((await inspect()).stage, "modules");
    await assert.rejects(
        runInNewContext(source, { window, location, document: { querySelectorAll: () => [] } }),
        { message: desktopWorldIssue.modules },
    );
});

test("retired composer commands have no desktop route", () => {
    for (const kind of [
        "todo-native-open",
        "todo-native-status",
        "todo-native-close",
        "todo-worktree",
        "composer-status",
        "composer-read",
        "composer-restore",
    ])
        assert.throws(() =>
            parseDesktopCommand({
                kind,
                id: crypto.randomUUID(),
                hostId: "local",
                accountId: "a",
                userId: "u",
                threadId: crypto.randomUUID(),
            }),
        );
});

test("the desktop shell recognizes the branded AppScope in memo and ref hooks", () => {
    const scope = { scope: { __scopeBrand: "AppScope" }, get: assert.fail, set: assert.fail };
    const component = () => null;
    for (const memoizedState of [{ current: scope }, [scope, []]]) {
        const provider = { type: component, memoizedState: { memoizedState } };
        const child = {
            type: component,
            memoizedState: {
                memoizedState: 1,
                next: { memoizedState: [new Map(), []] },
            },
        };
        assert.equal(findAppScope({ ...child, return: provider }), scope);
        assert.equal(findAppScope(child), undefined);
    }
});

const roots = ["/workspace/main", "/workspace/shared"];
const projects = {
    "native-project": { rootPaths: roots },
    "different-project": { rootPaths: [roots[0] ?? "", "/workspace/other"] },
};

test("local composer resolves an app-server ID to the native ID by the full project roots", () => {
    assert.equal(resolveLocalProjectId(projects, "server-project", roots), "native-project");
    assert.equal(resolveLocalProjectId(projects, "server-project", ["/workspace/main"]), undefined);
});

test("local composer preserves an exact ID and rejects ambiguous root matches", () => {
    const duplicateRoots = { ...projects, "duplicate-project": { rootPaths: roots } };
    assert.equal(resolveLocalProjectId(duplicateRoots, "native-project", roots), "native-project");
    assert.throws(() => resolveLocalProjectId(duplicateRoots, "server-project", roots), {
        message: desktopWorldIssue.ambiguous,
    });
});

const parent = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const child = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const remoteParent = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const remoteChild = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const unknown = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const remote = "remote-ssh-discovered:fixture";

function desktopSideChatFixture(registry: unknown) {
    const nativeHosts = new Map([
        [parent, "local"],
        [child, "local"],
        [remoteParent, remote],
        [remoteChild, remote],
    ]);
    const relation = { O_: { value: registry } };
    const host = {
        sb: { value: nativeHosts },
        qX: { value: "local fallback" },
    };
    const marker = (source: string) => ({ toString: () => source });
    const modules = Object.assign((key: string) => (key === "relation" ? relation : host), {
        m: {
            relation: marker("Bs: O_: w1: new Map"),
            host: marker('lG: qX: sb: managerHostId??null ??"local"'),
        },
    });
    const scope = {
        get<Value>(atom: { value: Value }, threadId?: string): Value {
            if (atom === relation.O_) return atom.value;
            assert.equal(atom, host.sb);
            return (nativeHosts.get(threadId ?? "") ?? null) as Value;
        },
        set: assert.fail,
    };
    return { modules, scope };
}

test("side work relation requires both endpoints to match the strict host selector", () => {
    const { modules, scope } = desktopSideChatFixture(
        new Map([
            [parent, [child, unknown, remoteChild]],
            [remoteParent, [remoteChild, child]],
            [unknown, [child]],
        ]),
    );
    assert.deepEqual(sideChatLinks(modules, scope, "local"), {
        kind: "available",
        links: [{ parentThreadId: parent, childThreadId: child }],
    });
    assert.deepEqual(sideChatLinks(modules, scope, remote), {
        kind: "available",
        links: [{ parentThreadId: remoteParent, childThreadId: remoteChild }],
    });
});

test("empty, malformed and unsupported side work registries produce distinct results", () => {
    const empty = desktopSideChatFixture(new Map());
    assert.deepEqual(sideChatLinks(empty.modules, empty.scope, "local"), {
        kind: "available",
        links: [],
    });
    for (const value of [{}, new Map([["bad parent", [child]]]), new Map([[parent, [false]]])]) {
        const invalid = desktopSideChatFixture(value);
        assert.deepEqual(sideChatLinks(invalid.modules, invalid.scope, "local"), {
            kind: "unavailable",
            reason: sideChatIssue.invalidIndex,
        });
    }
    const unsupported = Object.assign(empty.modules, { m: {} });
    assert.deepEqual(sideChatLinks(unsupported, empty.scope, "local"), {
        kind: "unavailable",
        reason: sideChatIssue.unsupported,
    });
});

test("the packaged context check distinguishes the workspace, React and AppScope in one call", async () => {
    const location = { origin: "app://-", pathname: "/index.html" };
    const win = {};
    const window = Object.assign(win, { top: win });
    const source = desktopContextSource().replace(
        "enhancerDesktopWorld.sampleDesktopContext();",
        "enhancerDesktopWorld.sampleDesktopContext(async()=>({m:{}}));",
    );
    const component = () => null;
    const scope = { scope: { __scopeBrand: "AppScope" }, get: assert.fail, set: assert.fail };
    const hook = { type: component, memoizedState: { memoizedState: { current: scope } } };
    for (const [workspace, stage] of [
        [null, "workspace"],
        [{}, "fiber"],
        [{ __reactFiber$fixture: {} }, "app-scope"],
        [{ __reactFiber$fixture: hook }, "account-atoms"],
    ] as const) {
        let calls = 0;
        const document = {
            querySelector: () => {
                calls++;
                return workspace;
            },
        };
        const result = await runInNewContext(source, { window, location, document });
        assert.equal(result.stage, stage);
        assert.equal(calls, 1);
        assert.deepEqual(Object.keys(result), ["stage"]);
    }
});

function indexedSideChats(modern: boolean, parents: unknown, children: unknown) {
    const index = { value: parents };
    const family = { value: children };
    const strict = { value: null };
    const table: Record<string, Record<string, unknown>> = {
        LATD: modern ? { I: index, B: family } : { Is: index, Bs: family },
        ds4y: modern ? { s: strict } : { sb: strict },
    };
    const modules = Object.assign((key: string) => table[key] ?? {}, {
        m: {
            LATD:
                "retainOnWrite: new Set .resolve( .delete( " +
                (modern ? "B: I: w:function" : "Bs: Is: w1:function"),
            ds4y:
                'managerHostId??null ??"local" conversationHostId ' +
                (modern ? "q: s:" : "lG: qX: sb:"),
        },
    });
    const scope = {
        get<T>(atom: { value: T }, id?: string) {
            if (atom === strict)
                return (id === remoteChild || id === remoteParent ? remote : "local") as T;
            if (atom === family) assert.equal(id, parent);
            return atom.value;
        },
        set: assert.fail,
    };
    return sideChatLinks(modules, scope, "local");
}

test("indexed Side Work parents resolve child families only on their strict host", () => {
    for (const modern of [true, false]) {
        assert.deepEqual(
            indexedSideChats(modern, new Set([parent, remoteParent]), [child, remoteChild]),
            {
                kind: "available",
                links: [{ parentThreadId: parent, childThreadId: child }],
            },
        );
        assert.deepEqual(indexedSideChats(modern, new Set(), undefined), {
            kind: "available",
            links: [],
        });
        assert.equal(indexedSideChats(modern, new Set(["invalid"]), []).kind, "unavailable");
        assert.equal(indexedSideChats(modern, new Set([parent]), [false]).kind, "unavailable");
        assert.equal(indexedSideChats(modern, new Map(), []).kind, "unavailable");
    }
});

test("packaged window checks keep English protocol details when the board is in Chinese", async (t) => {
    const initial = getLocale();
    t.after(() => setLocale(initial));
    const source = desktopWorldSource({ kind: "context" });
    const location = { origin: "app://-", pathname: "/index.html" };
    setLocale("zh-CN");
    const failure = await runInNewContext(source, { window: { top: {} }, location }).catch(
        (error: unknown) => error,
    );
    assert.equal(failure.message, desktopWorldIssue.window);
    const feedback = diagnosticText(failure.message);
    assert.equal(readText(feedback), "Codex 桌面窗口不可用。");
    setLocale("en-US");
    assert.equal(readText(feedback), "The Codex desktop window is unavailable.");
    assert.equal(desktopWorldSource({ kind: "context" }), source);
});
