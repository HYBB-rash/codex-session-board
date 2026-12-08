import type { ComposerAccess, ComposerSession } from "../../composer/contract.js";
import type { BoardService } from "../../extensions/service.js";
import type { OpenConversation } from "../host.js";

export function bindTodoComposer(
    composer: ComposerAccess,
    board: BoardService,
    close: () => void,
    changed: () => void,
    openConversation: OpenConversation,
) {
    let active: ComposerSession | undefined;
    let opening = false;
    const lifetime = new AbortController();
    const { signal } = lifetime;

    function release(session: ComposerSession) {
        if (active !== session) return;
        active = undefined;
        session.release();
    }

    return {
        async open(body?: object, origin?: HTMLElement, boardRoute?: string) {
            signal.throwIfAborted();
            if (active || opening) throw new Error("请先关闭当前 TODO");
            opening = true;
            try {
                const draft = await board.openTodo(body);
                signal.throwIfAborted();
                return await show(draft, origin, boardRoute);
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

    async function show(
        draft: Awaited<ReturnType<BoardService["openTodo"]>>,
        origin?: HTMLElement,
        boardRoute?: string,
    ) {
        const session = composer.claim({
            id: draft.binding.id,
            start: () => draft.navigate(boardRoute),
            submit: ({ draft: input, requestId }) => draft.save(input, requestId),
            saved() {
                release(session);
                close();
                changed();
            },
        });
        active = session;
        try {
            let registration = false;
            const opened = await openConversation(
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
                close();
                return { ok: true, registration: true };
            }
            if (!opened) throw new Error("TODO 输入栏未能打开");
            return { ok: true };
        } catch (error) {
            release(session);
            throw error;
        }
    }
}
