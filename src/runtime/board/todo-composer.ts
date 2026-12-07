/// <reference lib="dom" />

import type { DesktopConnection } from "../../extensions/desktop/connection.js";
import type { BoardService } from "../../extensions/service.js";
import type { TodoInput } from "../../extensions/todo/types.js";
import type { OpenConversation } from "../host.js";

interface Submission {
    id: string;
    requestId: string;
    input: TodoInput;
}

function submission(event: Event): Submission | undefined {
    if (!(event instanceof CustomEvent) || typeof event.detail !== "string") return;
    try {
        const value = JSON.parse(event.detail) as Partial<Submission> | null;
        if (typeof value?.id === "string" && typeof value.requestId === "string" && value.input)
            return { id: value.id, requestId: value.requestId, input: value.input };
    } catch {
        return;
    }
    return undefined;
}

export function bindTodoComposer(
    desktop: DesktopConnection,
    board: BoardService,
    close: () => void,
    openConversation: OpenConversation,
    report: (stage: string, detail: Record<string, unknown>) => void,
) {
    let active: Awaited<ReturnType<BoardService["openTodo"]>> | undefined;
    const lifetime = new AbortController();
    const { signal } = lifetime;

    function release(id: string) {
        if (active?.binding.id !== id) return;
        active = undefined;
        void desktop.navigate({ kind: "todo-native-close", id }).catch((error: unknown) => {
            if (!signal.aborted) report("todo-composer-close-failed", { error: String(error) });
        });
    }

    async function save(value: Submission, draft: NonNullable<typeof active>) {
        const { id, requestId, input } = value;
        let error: string | undefined;
        try {
            await draft.save(input, requestId);
        } catch (failure) {
            error = failure instanceof Error ? failure.message : String(failure);
        }
        if (signal.aborted) return;
        const acknowledged = !window.dispatchEvent(
            new CustomEvent("codex-enhancer:todo-result", {
                detail: JSON.stringify({ id, requestId, error }),
                cancelable: true,
            }),
        );
        if (!error && acknowledged && active === draft) {
            close();
            window.dispatchEvent(new Event("codex-enhancer:todo-changed"));
        }
    }

    function receive(event: Event) {
        const value = submission(event);
        if (value && active?.binding.id === value.id) void save(value, active);
    }

    window.addEventListener("codex-enhancer:todo-submit", receive, { signal });
    return {
        async open(body?: object, origin?: HTMLElement, boardRoute?: string) {
            signal.throwIfAborted();
            if (active) throw new Error("请先关闭当前 TODO");
            const draft = await board.openTodo(body);
            signal.throwIfAborted();
            const { id } = draft.binding;
            active = draft;
            try {
                let registration = false;
                const opened = await openConversation(
                    async () => {
                        const result = await draft.navigate(boardRoute);
                        registration = result === "registration";
                        return result;
                    },
                    origin,
                    {
                        draft: true,
                        closed: () => release(id),
                    },
                );
                signal.throwIfAborted();
                if (registration) {
                    release(id);
                    close();
                    return { ok: true, registration: true };
                }
                if (!opened) throw new Error("TODO 输入栏未能打开");
                return { ok: true };
            } catch (error) {
                release(id);
                throw error;
            }
        },
        stop() {
            lifetime.abort();
            if (active) release(active.binding.id);
        },
    };
}
