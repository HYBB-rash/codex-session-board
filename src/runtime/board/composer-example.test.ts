import assert from "node:assert/strict";
import { test } from "node:test";
import type { ComposerDraft } from "../../composer/contract.js";
import type { DesktopConnection } from "../../extensions/desktop/connection.js";
import { nativeComposerAccess } from "../composer-access.js";
import { claimReviewDraft } from "./composer-example.js";

const draft: ComposerDraft = {
    hostId: "local",
    cwd: null,
    text: " ",
    persisted: " ",
    document: { type: "doc" },
    attachments: [],
    settings: {
        model: null,
        effort: null,
        mode: "default",
        worktree: null,
        permission: { mode: "auto" },
    },
};

test("the independent feature can reject a submission and accept an attachment through the contract", async (context) => {
    const events = new EventTarget();
    const previous = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", events);
    context.after(() => Reflect.set(globalThis, "window", previous));
    const composer = nativeComposerAccess(
        { navigate: async () => undefined } as unknown as DesktopConnection,
        assert.fail,
    );
    const save = context.mock.fn(async (_input: ComposerDraft, _id: string) => {});
    const session = claimReviewDraft(composer, "review", async () => "composer", save);
    await session.open();
    function submit(input: ComposerDraft) {
        const result = new Promise<{ error?: string }>((resolve) => {
            events.addEventListener(
                "codex-enhancer:todo-result",
                (event) => {
                    assert.ok(event instanceof CustomEvent);
                    event.preventDefault();
                    resolve(JSON.parse(event.detail));
                },
                { once: true },
            );
        });
        events.dispatchEvent(
            new CustomEvent("codex-enhancer:todo-submit", {
                detail: JSON.stringify({ id: "review", requestId: "request-a", input }),
            }),
        );
        return result;
    }
    assert.equal((await submit(draft)).error, "请输入审阅内容或添加附件");
    assert.equal(save.mock.callCount(), 0);
    const withFile: ComposerDraft = {
        ...draft,
        attachments: [{ kind: "file", name: "review.txt", dataBase64: "YQ==" }],
    };
    assert.equal((await submit(withFile)).error, undefined);
    assert.deepEqual(save.mock.calls[0]?.arguments, [withFile, "request-a"]);
    composer.stop();
});
