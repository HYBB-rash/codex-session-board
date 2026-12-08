import assert from "node:assert/strict";
import { test } from "node:test";
import type { ComposerClaim, ComposerDraft } from "../../composer/contract.js";
import type { DesktopConnection } from "../../extensions/desktop/connection.js";
import type { BoardService, TodoDraftWrite } from "../../extensions/service.js";
import { nativeComposerAccess } from "../composer-access.js";
import { bindTodoComposer } from "./todo-composer.js";

test("unmounted TODO composer ignores a draft that finishes opening later", async (context) => {
    const previous = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", new EventTarget());
    context.after(() => Reflect.set(globalThis, "window", previous));
    let finish!: (draft: unknown) => void;
    const opening = new Promise((resolve) => {
        finish = resolve;
    });
    const calls: string[] = [];
    const composer = bindTodoComposer(
        nativeComposerAccess(
            { navigate: async () => calls.push("navigate") } as unknown as DesktopConnection,
            () => calls.push("proof"),
        ),
        { openTodo: () => opening } as unknown as BoardService,
        {
            closeConversation: () => calls.push("close"),
            async openConversation() {
                calls.push("open");
                return "opened";
            },
        },
        () => calls.push("changed"),
    );
    const pending = composer.open({});
    composer.stop();
    composer.stop();
    finish({ binding: { id: "old" } });
    await assert.rejects(pending);
    assert.deepEqual(calls, []);
});

test("an unregistered SSH TODO leaves the native registration dialog and releases its draft", async (context) => {
    const previous = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", new EventTarget());
    context.after(() => Reflect.set(globalThis, "window", previous));
    const close = context.mock.fn();
    const navigate = context.mock.fn(async () => "registration");
    const draft = { binding: { id: "ssh-todo" }, navigate };
    const composer = bindTodoComposer(
        nativeComposerAccess(
            { navigate: async () => undefined } as unknown as DesktopConnection,
            context.mock.fn(),
        ),
        { openTodo: async () => draft } as unknown as BoardService,
        {
            closeConversation: close,
            async openConversation(start, _origin, options) {
                if (typeof start !== "function") assert.fail("expected TODO draft callback");
                assert.equal(await start(), "registration");
                options?.closed?.();
                return "registration";
            },
        },
        context.mock.fn(),
    );
    const registration = { ok: true, registration: true };
    assert.deepEqual(await composer.open({}), registration);
    assert.deepEqual(await composer.open({}), registration);
    composer.stop();
    assert.equal(navigate.mock.callCount(), 2);
    assert.equal(close.mock.callCount(), 2);
});

test("TODO projects the submission before saving and keeps the semantic draft after rejection", async () => {
    const writes: TodoDraftWrite[] = [];
    const card = { accountScope: "scope" } as TodoDraftWrite["card"];
    const input = {
        text: "Native draft",
        persisted: "[Attachment](attachment.png)",
        document: { type: "doc" },
        attachments: [{ name: "attachment.png", kind: "image", dataBase64: "cGljdHVyZQ==" }],
    } as ComposerDraft;
    let reject!: (error: Error) => void;
    const saving = new Promise<never>((_resolve, failure) => {
        reject = failure;
    });
    let claim!: ComposerClaim;
    let closed = false;
    const draft = {
        binding: { id: "todo" },
        navigate: async () => "composer",
        preview: () => card,
        save() {
            assert.equal(closed, true);
            assert.equal(writes[0]?.kind, "save");
            return saving;
        },
        async reopen(recovered: ComposerDraft) {
            assert.deepEqual(recovered, input);
            return { ...draft, binding: { id: "recovered" } };
        },
    };
    const composer = bindTodoComposer(
        {
            claim(owner) {
                claim = owner;
                return {
                    open: async () => "ready",
                    status: async () => ({ kind: "ready" }),
                    readDraft: async () => input,
                    restoreDraft: async () => {},
                    release() {},
                };
            },
            stop() {},
        },
        { openTodo: async () => draft } as unknown as BoardService,
        {
            closeConversation: () => {
                closed = true;
            },
            async openConversation() {
                return "opened";
            },
        },
        (write) => writes.push(write),
    );
    await composer.open({});
    const operation = crypto.randomUUID();
    const pending = claim.submit({ requestId: operation, draft: input });
    assert.deepEqual(writes, [{ kind: "save", card, operation }]);
    reject(new Error("目标主机拒绝保存"));
    await pending;
    assert.deepEqual(writes[1], { kind: "failed", card, operation, message: "目标主机拒绝保存" });
    await assert.rejects(composer.open({ recover: { operation, accountScope: "other" } }));
    await composer.open({ recover: { operation, accountScope: "scope" } });
    assert.equal(claim.id, "recovered");
    composer.stop();
});
