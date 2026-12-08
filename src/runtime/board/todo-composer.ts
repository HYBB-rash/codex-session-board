import type { ComposerAccess, ComposerDraft, ComposerSession } from "../../composer/contract.js";
import type { BoardService, TodoDraftWrite } from "../../extensions/service.js";
import type { NavigationLayout } from "../../navigation/contract.js";

export function bindTodoComposer(
    composer: ComposerAccess,
    board: BoardService,
    layout: Pick<NavigationLayout, "openConversation" | "closeConversation">,
    changed: (write: TodoDraftWrite) => void,
) {
    let active: ComposerSession | undefined;
    let opening = false;
    const lifetime = new AbortController();
    const { signal } = lifetime;
    type Draft = Awaited<ReturnType<BoardService["openTodo"]>>;
    const recovery = new Map<
        string,
        {
            input: ComposerDraft;
            draft: Draft;
            write: TodoDraftWrite;
        }
    >();

    function release(session: ComposerSession) {
        if (active !== session) return;
        active = undefined;
        session.release();
    }

    function recoveryFor(request?: { accountScope: string; operation: string }) {
        if (!request) return;
        const saved = recovery.get(request.operation);
        if (!saved || request.accountScope !== saved.write.card.accountScope)
            throw new Error("找不到这条待恢复的 TODO 草稿");
        return saved;
    }

    return {
        async open(
            body?: object & { recover?: { accountScope: string; operation: string; check?: true } },
            origin?: HTMLElement,
            boardRoute?: string,
        ) {
            signal.throwIfAborted();
            const request = body?.recover;
            const saved = recoveryFor(request);
            if (saved && request?.check) {
                if (saved.write.kind !== "checking") return;
                finish(
                    saved,
                    await saved.draft.status(saved.write.operation),
                    "目标主机未保存这条 TODO，可恢复草稿后重试",
                );
                return;
            }
            if (active || opening) throw new Error("请先关闭当前 TODO");
            if (saved && saved.write.kind !== "failed") throw new Error("请等待 TODO 核对完成");
            opening = true;
            try {
                const draft = saved
                    ? await saved.draft.reopen(saved.input)
                    : await board.openTodo(body);
                signal.throwIfAborted();
                return await show(draft, origin, boardRoute, saved?.write.operation);
            } finally {
                opening = false;
            }
        },
        stop() {
            lifetime.abort();
            if (active) release(active);
            composer.stop();
        },
    };

    function finish(
        saved: NonNullable<ReturnType<typeof recovery.get>>,
        card: TodoDraftWrite["card"] | null | undefined,
        message: string,
    ) {
        const { operation } = saved.write;
        saved.write = card
            ? { kind: "saved", card, operation }
            : card === null
              ? { ...saved.write, kind: "checking" }
              : { ...saved.write, kind: "failed", message };
        if (card) recovery.delete(operation);
        if (!signal.aborted) changed(saved.write);
    }

    async function show(
        draft: Draft,
        origin?: HTMLElement,
        boardRoute?: string,
        previous?: string,
    ) {
        const session = composer.claim({
            id: draft.binding.id,
            start: () => draft.navigate(boardRoute),
            async submit({ draft: input, requestId }) {
                const card = draft.preview(input);
                const write: TodoDraftWrite = { kind: "save", card, operation: requestId };
                const saved = { input, draft, write };
                if (previous) recovery.delete(previous);
                recovery.set(requestId, saved);
                changed(write);
                release(session);
                layout.closeConversation();
                try {
                    finish(
                        saved,
                        await draft.save(input, requestId),
                        "未能保存 TODO，可恢复草稿后重试",
                    );
                } catch (cause) {
                    finish(
                        saved,
                        undefined,
                        cause instanceof Error ? cause.message : String(cause),
                    );
                }
            },
            saved() {},
        });
        active = session;
        try {
            let registration = false;
            const result = await layout.openConversation(
                async () => {
                    const result = await session.open();
                    registration = result === "registration";
                    return result;
                },
                origin,
                { draft: "todo", closed: () => release(session) },
            );
            signal.throwIfAborted();
            if (registration) {
                release(session);
                layout.closeConversation();
                return { ok: true, registration: true };
            }
            if (result !== "opened") throw new Error("TODO 输入栏未能打开");
            return { ok: true };
        } catch (error) {
            release(session);
            throw error;
        }
    }
}
