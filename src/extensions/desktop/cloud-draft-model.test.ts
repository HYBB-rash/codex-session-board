import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudDraftModel } from "./cloud-draft-model.js";
import type { DesktopScope } from "./world.js";

function picker() {
    const preference = { slug: "work" };
    const chat = { slug: "chat", versionId: "default" };
    const workOnly = { value: false },
        access = { value: { isCapable: true, isLoading: false, isError: false } },
        limits = { value: [] as { model_slug: string }[] };
    const selected = { value: preference },
        merged = { value: true };
    const config = { isWorkModeModel: false, tags: [] as string[] };
    const models = {
        modelConfigBySlug: { work: { isWorkModeModel: true }, chat: config },
        workspaceModelPolicy: { newThreadPrecedence: "default" },
    };
    const query = {
        value: { isSuccess: true, isPlaceholderData: false, isError: false, data: models },
    };
    let available = true;
    const c: Record<string, { exports: Record<string, unknown> }> = {
        Q8aV: { exports: { startNewConversation: () => assert.fail() } },
        kYSX: { exports: { s: merged } },
        OFP1: { exports: { A: workOnly, l: { value: { status: "allowed" } } } },
        ChYf: { exports: { G: access } },
        Woj8: { exports: { $: limits } },
        lTvi: { exports: { K: query } },
        SPnB: { exports: { e: { value: "plan" } } },
        p4N2: { exports: { n: selected } },
        uIWx: {
            exports: {
                E: () => chat,
                p: (_models: unknown, pref: unknown) => pref,
                k: (_models: unknown, pref: unknown) => pref,
                v: (source: unknown, choice: unknown, plan: unknown) =>
                    source === models && choice === chat && plan === "plan" && available,
            },
        },
    };
    const modules = Object.assign(() => assert.fail("must use loaded modules"), {
        c,
        m: {
            Q8aV: 'freshChatModel preferWorkMode codexAppMode onFreshChatDraftCreated "iLYI"',
            kYSX: "merged_picker isCapable s:",
            OFP1: "Unrestricted work_mode A:()=> l:()=>",
            ChYf: "isCapable isError isLoading G:()=>",
            Woj8: "model_limits resets_after $:()=>",
            lTvi: '"chatgpt-models" "merged" "/models" K:',
            SPnB: "chatGptAuthenticatedUserId$ hasChatGptToken planType e:()=>",
            p4N2: "migrationOwner prefill picker n:()=>",
            uIWx: "workspaceModelPolicy defaultModelSlug isWorkModeModel E:()=> v: p:function k:function",
        },
    });
    let notify: (() => void) | undefined;
    const scope: DesktopScope = {
        get(atom, key) {
            if (atom === access) assert.deepEqual(key, { name: "chatgpt" });
            return atom.value;
        },
        set: () => assert.fail("global preference must not change"),
        watch(run) {
            notify = () => run(scope);
            notify();
            return () => {
                notify = undefined;
            };
        },
    };
    const controller = new AbortController();
    return {
        c,
        chat,
        preference,
        selected,
        query,
        merged,
        models,
        config,
        workOnly,
        limits,
        access,
        controller,
        disable() {
            available = false;
        },
        settle() {
            query.value.isSuccess = true;
            notify?.();
        },
        watching: () => !!notify,
        read: (mode: "chat" | "work" = "chat") =>
            cloudDraftModel(modules, scope, mode, controller.signal),
    };
}

test("the merged picker uses a native Chat default for this draft only", async () => {
    const p = picker();
    assert.equal((await p.read()).freshChatModel, p.chat);
    assert.equal(p.selected.value, p.preference);
    assert.deepEqual(await p.read("work"), { preferWorkMode: true });
    p.selected.value = p.chat;
    assert.deepEqual(await p.read(), {});
    p.merged.value = false;
    assert.deepEqual(await p.read("work"), {});
    Reflect.deleteProperty(p.c, "Q8aV");
    p.merged.value = true;
    assert.deepEqual(await p.read(), {});
});

test("the picker cannot override workspace policy, authorization, quota or model availability", async () => {
    const changes: ((p: ReturnType<typeof picker>) => void)[] = [
        (p) => {
            p.workOnly.value = true;
        },
        (p) => {
            p.access.value.isCapable = false;
        },
        (p) => {
            p.access.value.isLoading = true;
        },
        (p) => {
            p.models.workspaceModelPolicy.newThreadPrecedence = "prefer_policy";
        },
        (p) => {
            p.config.isWorkModeModel = true;
        },
        (p) => {
            p.config.tags.push("hidden");
        },
        (p) => {
            p.limits.value.push({ model_slug: "chat" });
        },
        (p) => p.disable(),
        (p) => {
            Reflect.deleteProperty(p.c, "uIWx");
        },
    ];
    for (const change of changes) {
        const p = picker();
        change(p);
        await assert.rejects(p.read(), /Chat 模型/);
    }
});

test("a cold picker releases its observer and checks scope and permissions again", async () => {
    for (const when of ["ready", "aborted", "switched", "blocked", "placeholder"]) {
        const p = picker();
        p.query.value.isSuccess = false;
        const pending = p.read();
        assert(p.watching());
        if (when === "aborted") p.controller.abort();
        if (when === "switched") p.merged.value = false;
        if (when === "blocked") p.workOnly.value = true;
        if (when === "placeholder") {
            p.query.value.isPlaceholderData = true;
            p.query.value.isError = true;
        }
        p.settle();
        if (when === "ready") assert.equal((await pending).freshChatModel, p.chat);
        else await assert.rejects(pending, /Chat 模型/);
        assert(!p.watching());
    }
});
