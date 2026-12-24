import assert from "node:assert/strict";
import { test } from "node:test";
import { sha256Hex } from "../encoding.js";
import { watchClientCache } from "./cloud-passive.js";
import { accountKey, isThreadId } from "./identity.js";
import { bindWorkMessages } from "./work-messages.js";

const account = { accountId: "workspace", userId: "user" };
function fixture() {
    const values = new Map<string, unknown>([
        ["user", account.userId],
        ["account", account.accountId],
        ["auth", { ...account, authMethod: "chatgpt", authenticatedAccountId: account.accountId }],
    ]);
    const cache = { getAll: () => [] };
    const watchers = new Set<() => void>();
    const calls: string[] = [];
    const scope = {
        queryClient: { getQueryCache: () => cache },
        query: {
            async fetch(query: string, id: string) {
                assert.equal(query, "native");
                calls.push(id);
            },
        },
        get: (key: string) => values.get(key),
        watch(check: (reader: unknown) => void) {
            const run = () => check(scope);
            watchers.add(run);
            run();
            return () => watchers.delete(run);
        },
    };
    const binding = { scope, abortController: new AbortController() };
    const entries = {
        iDH4: ["getManagerForHost", { l: () => binding }],
        SPnB: [
            "chatGptAuthenticatedUserId$ chatGptAuthenticatedAccountId$",
            {
                P: "auth",
                chatGptAuthenticatedUserId$: "user",
                chatGptAuthenticatedAccountId$: "account",
            },
        ],
        pio6: [
            'chatGptConversationQueryById$:()=> "chatgpt-conversation" mergeActiveBranch conversation_deleted',
            { chatGptConversationQueryById$: "native" },
        ],
    } as const;
    const loader = Object.assign(() => assert.fail("unexpected module initialization"), {
        m: Object.fromEntries(
            Object.entries(entries).map(([key, [marker]]) => [key, { toString: () => marker }]),
        ),
        c: Object.fromEntries(
            Object.entries(entries).map(([id, [, exports]]) => [id, { id, exports }]),
        ),
    });
    const target = new EventTarget();
    const controller = new AbortController();
    const context = {
        target,
        generation: crypto.randomUUID(),
        current: () => true,
        signal: controller.signal,
    };
    watchClientCache(target, scope.queryClient, accountKey(account), "watch");
    return { target, context, loader, controller, binding, values, watchers, calls };
}

test("Work reads reuse the authenticated native query and leave no observer", async () => {
    const { loader, context, watchers, calls } = fixture();
    const id = crypto.randomUUID();
    assert(isThreadId(id));
    const key = await sha256Hex(accountKey(account));
    await bindWorkMessages(loader, context, async (access) => {
        assert.equal(access.generation, context.generation);
        assert.equal(access.accountScope, key);
        await access.fetch(id);
    });
    assert.deepEqual(calls, [id]);
    assert.equal(watchers.size, 0);
    Reflect.deleteProperty(loader.c, "pio6");
    await assert.rejects(
        bindWorkMessages(loader, context, () => assert.fail()),
        { assistanceIssue: "workUnavailable" },
    );
});

test("retired panel, owner, native cache, query module or caller revokes late Work results", async () => {
    const retire: ((state: ReturnType<typeof fixture>) => void)[] = [
        ({ values, watchers }) => {
            values.set("user", "different");
            for (const run of watchers) run();
            values.set("user", account.userId);
        },
        ({ context }) => {
            context.current = () => false;
        },
        ({ binding }) => binding.abortController.abort(),
        ({ target }) => target.dispatchEvent(new Event("watch:stop")),
        ({ loader }) => Reflect.deleteProperty(loader.c, "pio6"),
        ({ controller }) => controller.abort(),
    ];
    for (const revoke of retire) {
        const current = fixture();
        const request = bindWorkMessages(current.loader, current.context, async () => {
            revoke(current);
            return "stale";
        });
        await assert.rejects(request);
        assert.equal(current.watchers.size, 0);
    }
});
