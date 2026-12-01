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
    parentElement: { querySelectorAll: () => [], append: () => undefined },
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
    read: () => ({ ...input, settings: { ...input.settings }, files: [], images: [] }),
    resetDocument: (_document?: TodoInput["document"]) => undefined,
    restoreImages: (_images: object[]) => undefined,
    restoreFiles: (_files: object[]) => undefined,
};

function FakeElement() {}

function FakeMutationObserver() {
    return { disconnect: () => undefined, observe: () => undefined };
}

function rendererFixture() {
    const window = Object.assign(new EventTarget(), { clearTimeout, setTimeout });
    runInNewContext(todoNativeBootSource(), {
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
    });
    const bridge = Reflect.get(window, "__codexEnhancerTodoNative") as {
        version: 1;
        arm(value: typeof binding): void;
        ready(id: string): boolean;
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

    bridge.bind(binding.id, native);
    await new Promise<void>(queueMicrotask);
    assert.equal(bridge.ready(binding.id), true);
    assert.equal(bridge.save(binding.id, { ...editor }), undefined);
    await bridge.save(binding.id, editor);
    assert.equal(bridge.save(binding.id, editor), undefined);
    assert.equal(bridge.disarm(binding.id), false);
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
