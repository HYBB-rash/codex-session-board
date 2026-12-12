import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import type { TodoInput } from "../extensions/todo/types.js";
import { todoNativeBootSource } from "./todo-native-bridge.js";

const input: TodoInput = {
    hostId: "local",
    cwd: "/fixture",
    text: "fixture",
    persisted: "fixture",
    document: { type: "doc" },
    attachments: [],
    settings: {
        model: "fixture-model",
        effort: "medium",
        mode: "default",
        worktree: null,
        permission: { mode: "auto" },
    },
};
const editor = {
    isConnected: true,
    closest: () => null,
    parentElement: { querySelectorAll: () => [], append: (): void => {} },
};
const binding = {
    id: "fixture-a",
    hostId: "local",
    projectId: null,
    cwd: "/fixture",
    accountId: "fixture-account",
    userId: "fixture-user",
};
const native = {
    ...binding,
    draftId: "client-new-thread:fixture-native-draft",
    editor,
    sendLabel: "Send",
    settingsReady: true,
    read: () => ({
        ...input,
        text: "",
        persisted: "",
        settings: { ...input.settings },
        files: [],
        images: [],
    }),
    resetDocument: (_document?: TodoInput["document"]): void => undefined,
    restoreImages: (_images: object[]) => undefined,
    restoreFiles: (_files: object[]) => undefined,
};

function FakeElement() {}

function FakeMutationObserver() {
    return { disconnect: () => undefined, observe: () => undefined };
}

function rendererFixture(isolatedDrafts = false) {
    const window = Object.assign(new EventTarget(), { clearTimeout, setTimeout });
    runInNewContext(
        todoNativeBootSource(isolatedDrafts ? "fixture-sha256" : null, isolatedDrafts),
        {
            window,
            CustomEvent,
            HTMLElement: FakeElement,
            MutationObserver: FakeMutationObserver,
            queueMicrotask,
            crypto,
            CSS: { escape: (value: string) => value },
            document: {
                createElement: () => ({
                    setAttribute: () => undefined,
                    remove: () => undefined,
                    style: {},
                }),
            },
        },
    );
    const bridge = Reflect.get(window, "__codexEnhancerTodoNative") as {
        version: 1;
        arm(value: typeof binding & { input?: TodoInput }): void;
        expectDraft(id: string, draftId: string): void;
        ready(id: string): boolean;
        readDraft(id: string): Promise<TodoInput>;
        restoreDraft(id: string, expected: TodoInput, draft: TodoInput): Promise<void>;
        bind(id: string, value: typeof native): void;
        save(id: string, value: typeof editor): Promise<void> | undefined;
        disarm(id: string): boolean;
        mode(thread: string | null): "default" | "plan" | undefined;
        setMode(thread: string | null, value: "default" | "plan"): boolean;
        permission(thread: string | null, hostId?: string): { mode?: string } | undefined;
        setPermission(
            thread: string | null,
            hostId: string | undefined,
            value: { mode?: string; profileId?: string | null },
        ): boolean;
        environment(hostId: string, cwd: string): string | null | undefined;
        setEnvironment(hostId: string, cwd: string, value: string): boolean;
    };
    return { window, bridge };
}

test("native TODO bridge accepts only the armed owner and controller", async () => {
    const { window, bridge } = rendererFixture();
    const observed: { id: string; requestId: string; input: TodoInput }[] = [];
    window.addEventListener("codex-enhancer:todo-submit", (event) => {
        if (event instanceof CustomEvent) observed.push(JSON.parse(event.detail));
    });
    assert.equal(bridge.version, 1);
    bridge.arm(binding);
    bridge.bind(binding.id, { ...native, userId: "wrong-owner" });
    await new Promise<void>(queueMicrotask);
    assert.equal(bridge.ready(binding.id), false);
    assert.equal(bridge.save(binding.id, editor), undefined);

    let text = "";
    bridge.bind(binding.id, { ...native, read: () => ({ ...native.read(), text }) });
    await new Promise<void>(queueMicrotask);
    text = input.text;
    assert.equal(bridge.ready(binding.id), true);
    assert.equal(bridge.save(binding.id, { ...editor }), undefined);
    await bridge.save(binding.id, editor);
    assert.equal(bridge.save(binding.id, editor), undefined);
    assert.throws(() => bridge.arm(binding), /已被接管/);
    const first = observed[0];
    assert.equal(first?.input.settings.model, null);
    assert.equal(first?.input.text, input.text);

    window.dispatchEvent(
        new CustomEvent("codex-enhancer:todo-result", {
            detail: JSON.stringify({
                id: binding.id,
                requestId: first?.requestId,
                error: "fixture",
            }),
        }),
    );
    await bridge.save(binding.id, editor);
    const second = observed[1];
    assert.equal(second?.requestId, first?.requestId);
    assert.equal(
        window.dispatchEvent(
            new CustomEvent("codex-enhancer:todo-result", {
                cancelable: true,
                detail: JSON.stringify({
                    id: binding.id,
                    requestId: "unrelated",
                }),
            }),
        ),
        true,
    );
    assert.equal(
        window.dispatchEvent(
            new CustomEvent("codex-enhancer:todo-result", {
                cancelable: true,
                detail: JSON.stringify({ id: binding.id, requestId: second?.requestId }),
            }),
        ),
        false,
    );
    assert.equal(observed.length, 2);
    assert.equal(bridge.ready(binding.id), false);
});

test("native TODO bridge resets a reused controller on open and close", async () => {
    const { bridge } = rendererFixture();
    const resets: string[] = [];
    const reused = {
        ...native,
        resetDocument: (document?: TodoInput["document"]) =>
            void resets.push(document?.type ?? "empty"),
        restoreImages: (images: object[]) => void resets.push(`images=${images.length}`),
        restoreFiles: (files: object[]) => void resets.push(`files=${files.length}`),
    };
    bridge.arm(binding);
    bridge.bind(binding.id, reused);
    await new Promise<void>(queueMicrotask);
    assert.equal(bridge.ready(binding.id), true);
    assert.equal(bridge.mode(null), "default");
    assert.equal(bridge.setMode("some-existing-thread", "plan"), false);
    assert.equal(bridge.setMode(reused.draftId, "plan"), true);
    assert.equal(bridge.mode(null), "plan");
    assert.equal(bridge.setPermission(null, undefined, { mode: "manual" }), false);
    assert.equal(bridge.setPermission(null, "other-host", { mode: "manual" }), false);
    assert.equal(
        bridge.setPermission("some-existing-thread", binding.hostId, { mode: "manual" }),
        false,
    );
    assert.equal(bridge.setPermission(reused.draftId, binding.hostId, { mode: "manual" }), true);
    assert.equal(bridge.setPermission(null, binding.hostId, { profileId: null }), true);
    assert.equal(bridge.permission(null), undefined);
    assert.equal(bridge.permission(null, binding.hostId)?.mode, "manual");
    assert.equal(bridge.setEnvironment(binding.hostId, "/wrong", "/config.toml"), false);
    assert.equal(bridge.setEnvironment(binding.hostId, binding.cwd, "/config.toml"), true);
    assert.equal(bridge.environment(binding.hostId, binding.cwd), "/config.toml");
    assert.equal(bridge.disarm(binding.id), true);
    assert.equal(bridge.mode(null), undefined);
    assert.equal(bridge.permission(null, binding.hostId), undefined);
    bridge.arm({ ...binding, id: "fixture-b" });
    bridge.bind("fixture-b", { ...reused, draftId: "client-new-thread:second-draft" });
    await new Promise<void>(queueMicrotask);
    assert.equal(bridge.ready("fixture-b"), true);
    assert.equal(bridge.mode(null), "default");
    assert.equal(bridge.environment(binding.hostId, binding.cwd), undefined);
    const clear = ["empty", "images=0", "files=0"];
    assert.deepEqual(resets, [...clear, ...clear, ...clear]);
});

test("replacement invalidates a pending save and release leaves the next mount alone", async () => {
    const { window, bridge } = rendererFixture();
    const received: string[] = [];
    window.addEventListener("codex-enhancer:todo-submit", (event) => {
        if (event instanceof CustomEvent) received.push(JSON.parse(event.detail).requestId);
    });
    let text = "";
    const bound = { ...native, read: () => ({ ...native.read(), text }) };
    bridge.arm(binding);
    bridge.bind(binding.id, bound);
    await new Promise<void>(queueMicrotask);
    text = "draft";
    bridge.bind(binding.id, { ...bound });
    await bridge.save(binding.id, editor);
    assert.equal(received.length, 1);
    bridge.bind(binding.id, { ...bound, editor: { ...editor } });
    assert.equal(bridge.ready(binding.id), false);
    assert.equal(bridge.disarm(binding.id), true);
    bridge.arm({ ...binding, id: "next" });
    bridge.bind("next", native);
    await new Promise<void>(queueMicrotask);
    assert.equal(
        window.dispatchEvent(
            new CustomEvent("codex-enhancer:todo-result", {
                cancelable: true,
                detail: JSON.stringify({ id: binding.id, requestId: received[0] }),
            }),
        ),
        true,
    );
    assert.equal(bridge.disarm(binding.id), false);
    assert.equal(bridge.ready("next"), true);
    assert.equal(bridge.disarm("next"), true);
});

test("hydration leaves an existing draft alone", async () => {
    const { bridge } = rendererFixture();
    let resets = 0;
    bridge.arm(binding);
    bridge.bind(binding.id, {
        ...native,
        read: () => ({ ...native.read(), text: "entered before hydration" }),
        resetDocument: () => void resets++,
    });
    await new Promise<void>(queueMicrotask);
    assert.equal(bridge.ready(binding.id), false);
    assert.equal(bridge.disarm(binding.id), true);
    assert.equal(resets, 0);
});

test("restore uses the last observed draft and refuses to overwrite later input", async () => {
    const { bridge } = rendererFixture();
    let text = "";
    let document = native.read().document;
    const bound = {
        ...native,
        read: () => ({ ...native.read(), text, document }),
        resetDocument(next?: typeof document) {
            document = next ?? native.read().document;
            text = document.content?.[0]?.type ?? "";
        },
        restoreMode() {},
        restoreWorktree() {},
        restorePermission() {},
        async restoreModel() {
            return true;
        },
    };
    bridge.arm(binding);
    bridge.bind(binding.id, bound);
    await new Promise<void>(queueMicrotask);
    const empty = await bridge.readDraft(binding.id);
    text = "new input";
    const draft = {
        ...empty,
        text: "restored",
        document: { type: "doc", content: [{ type: "restored" }] },
    };
    await assert.rejects(bridge.restoreDraft(binding.id, empty, draft), /草稿已变更/);
    assert.equal(text, "new input");
    await bridge.restoreDraft(binding.id, await bridge.readDraft(binding.id), draft);
    assert.equal((await bridge.readDraft(binding.id)).text, "restored");
    assert.equal(bridge.disarm(binding.id), true);
});

test("a native editor that falls back to local reports incomplete worktree restoration", async () => {
    const { bridge } = rendererFixture();
    let receive!: (message: string) => void;
    const failure = new Promise<string>((resolve) => {
        receive = resolve;
    });
    const worktree: TodoInput["settings"]["worktree"] = {
        startingState: { type: "branch", branchName: "main" },
        environmentConfigPath: null,
    };
    const saved = { ...input, settings: { ...input.settings, model: null, worktree } };
    const bound = {
        ...native,
        editor: {
            ...editor,
            parentElement: {
                ...editor.parentElement,
                append: (badge?: { textContent: string }) => receive(badge?.textContent ?? ""),
            },
        },
        restoreMode() {},
        restoreWorktree() {},
        restorePermission() {},
    };
    bridge.arm({ ...binding, input: saved });
    bridge.bind(binding.id, bound);
    assert.match(await failure, /只恢复了一部分.*未能恢复工作树/);
    assert.equal(bridge.ready(binding.id), false);
    assert.equal(bridge.save(binding.id, bound.editor), undefined);
    assert.equal(bridge.disarm(binding.id), true);
});

test("a route with its own draft slot cannot bind the shared home draft", async () => {
    const { bridge } = rendererFixture(true);
    bridge.arm(binding);
    const isolated = { ...native, draftId: "client-new-thread:isolated" };
    bridge.expectDraft(binding.id, isolated.draftId);
    bridge.bind(binding.id, native);
    await new Promise<void>(queueMicrotask);
    assert.equal(bridge.ready(binding.id), false);
    bridge.bind(binding.id, isolated);
    await new Promise<void>(queueMicrotask);
    assert.equal(bridge.ready(binding.id), true);
    assert.equal((await bridge.readDraft(binding.id)).source?.rendererSha256, "fixture-sha256");
    assert.equal(bridge.disarm(binding.id), true);
});

test("a structured approval survives the native snapshot and a changed flag blocks restoration", async () => {
    const { bridge } = rendererFixture();
    const granular = {
        sandbox_approval: false,
        rules: false,
        skill_approval: false,
        request_permissions: true,
        mcp_elicitations: true,
    };
    const permission = { mode: "granular", useOverride: true, approvalPolicy: { granular } };
    const bound = {
        ...native,
        read: () => ({ ...native.read(), settings: { ...input.settings, permission } }),
        restoreMode() {},
        restorePermission() {},
        restoreWorktree() {},
    };
    bridge.arm(binding);
    bridge.bind(binding.id, bound);
    await new Promise<void>(queueMicrotask);
    const saved = await bridge.readDraft(binding.id);
    assert.deepEqual(saved.settings.permission.approvalPolicy, { granular });
    const changed = structuredClone(saved);
    changed.settings.permission.approvalPolicy = { granular: { ...granular, rules: true } };
    await assert.rejects(bridge.restoreDraft(binding.id, saved, changed), /未能恢复审批设置/);
    assert.equal(bridge.ready(binding.id), false);
    assert.equal(bridge.disarm(binding.id), true);
});
