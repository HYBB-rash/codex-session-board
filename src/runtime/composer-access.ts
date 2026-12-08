import type {
    ComposerAccess,
    ComposerClaim,
    ComposerDraft,
    ComposerSession,
    ComposerSessionStatus,
} from "../composer/contract.js";
import type { DesktopConnection } from "../extensions/desktop/connection.js";

interface Submission {
    id: string;
    requestId: string;
    input: ComposerDraft;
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

function acknowledge(id: string, requestId: string, error?: string) {
    return !window.dispatchEvent(
        new CustomEvent("codex-enhancer:todo-result", {
            detail: JSON.stringify({ id, requestId, error }),
            cancelable: true,
        }),
    );
}

export function nativeComposerAccess(
    desktop: DesktopConnection,
    report: (stage: string, detail: Record<string, unknown>) => void,
): ComposerAccess {
    const lifetime = new AbortController();
    let active: { claim: ComposerClaim; session: ComposerSession; pending?: string } | undefined;

    async function deliver(value: Submission, owner: NonNullable<typeof active>) {
        const { id, requestId, input } = value;
        owner.pending = requestId;
        let error: string | undefined;
        try {
            await owner.claim.submit({ requestId, draft: input });
        } catch (failure) {
            error = failure instanceof Error ? failure.message : String(failure);
        }
        if (active !== owner) return;
        delete owner.pending;
        if (acknowledge(id, requestId, error) && !error && active === owner) owner.claim.saved();
    }

    window.addEventListener(
        "codex-enhancer:todo-submit",
        (event) => {
            const value = submission(event);
            if (!value || active?.claim.id !== value.id) return;
            if (!active.pending) void deliver(value, active);
            else if (active.pending !== value.requestId)
                acknowledge(value.id, value.requestId, "正在确认上一次保存，请稍后重试");
        },
        { signal: lifetime.signal },
    );

    function claim(owner: ComposerClaim): ComposerSession {
        lifetime.signal.throwIfAborted();
        if (active) throw new Error("原生输入栏的提交权已被接管");
        const { id } = owner;
        function assertOwner() {
            if (active?.session !== session) throw new Error("原生输入栏会话已释放");
        }
        let opening: Promise<"ready" | "registration"> | undefined;
        const session: ComposerSession = {
            open() {
                assertOwner();
                opening ??= owner.start().then((result) => {
                    if (result === "registration") return result;
                    assertOwner();
                    if (result !== "composer") throw new Error("原生输入栏未就绪");
                    return "ready";
                });
                return opening;
            },
            async status() {
                if (active?.session !== session) return { kind: "released" };
                if (!opening) return { kind: "opening" };
                const status = await desktop.navigate({ kind: "composer-status", id });
                return active?.session === session
                    ? (status as ComposerSessionStatus)
                    : { kind: "released" };
            },
            async readDraft() {
                assertOwner();
                const draft = await desktop.navigate({ kind: "composer-read", id });
                assertOwner();
                return draft as ComposerDraft;
            },
            async restoreDraft(expected, draft) {
                assertOwner();
                await desktop.navigate({ kind: "composer-restore", id, expected, draft });
                assertOwner();
            },
            release() {
                if (active?.session !== session) return;
                active = undefined;
                if (!opening) return;
                void desktop.navigate({ kind: "todo-native-close", id }).catch((error: unknown) => {
                    if (!lifetime.signal.aborted)
                        report("todo-composer-close-failed", { error: String(error) });
                });
            },
        };
        active = { claim: owner, session };
        return session;
    }

    return {
        claim,
        stop() {
            lifetime.abort();
            active?.session.release();
        },
    };
}
