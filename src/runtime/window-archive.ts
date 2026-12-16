import type {
    ArchiveImpact,
    ArchiveOperation,
    ArchiveReply,
} from "../extensions/desktop/archive-operation.js";
import type { DesktopAccount } from "../extensions/desktop/identity.js";

type Scope = { get(atom: unknown, key?: string | { hostId: string; threadId: string }): unknown };
type Schedule = { id: string; name: string; targetThreadId: string; status: string };
type ThreadView = {
    threadRuntimeStatus?: { type: string };
    latestTurnId?: string;
    summary?: { threadRuntimeStatus?: { type: string } };
};
type OpenModal = (
    scope: Scope,
    modal: object,
    props: object,
    options: { onDispose(): void },
) => void;
type CloseModal = (scope: Scope, modal: object) => void;
interface ArchiveModules {
    (
        key: "SPnB",
    ): { chatGptAuthenticatedAccountId$: unknown; chatGptAuthenticatedUserId$: unknown };
    (key: "Biv6"): { M5: unknown; ok: unknown; Bt: unknown; hO: unknown };
    (key: "qKlE"): { Pu: unknown; P: unknown };
    (key: "Y0tG"): { F$(item: unknown): item is Schedule; uL(id: string): string };
    (key: "meUz"): { Qj8(item: unknown): item is Schedule; JXB(id: string): string };
    (key: "nu0B"): { P: object };
    (
        key: "X6Vn",
    ): {
        O0: unknown;
        qf: OpenModal;
        Oo: CloseModal;
        v: unknown;
        q: OpenModal;
        O: CloseModal;
    };
    (
        key: "PupU",
    ): {
        Q(
            scope: Scope,
            input: {
                archiveSource: string;
                conversationId: string;
                hostId: string;
                onFeedback?: (history: unknown) => void;
                onUndoSuccess(): void;
                onRedoStart(): void;
            },
        ): Promise<void>;
    };
    (
        key: "H4Rl",
    ): {
        W(
            scope: Scope,
            history: unknown,
            target: { conversationId: string; isSideChat: boolean },
        ): void;
    };
    (
        key: "Dgwo",
    ): {
        V(
            scope: Scope,
            host: string,
        ): {
            unarchiveConversation(
                id: string,
                options: { useAppServerPins: boolean },
            ): Promise<unknown>;
        };
    };
    (key: "ay73"): { XF: unknown; _(): boolean };
}

type Schedules = {
    status: string;
    data?: { items: unknown[]; fetchedFor?: DesktopAccount };
    refetch(options: { throwOnError: true }): Promise<Schedules>;
};

export type UndoReceipts = Map<
    string,
    (request: ArchiveOperation, source: AbortSignal) => Promise<boolean>
>;

export async function windowArchive(
    load: ArchiveModules,
    scope: Scope,
    request: ArchiveOperation,
    current: () => boolean,
    signal: AbortSignal,
    currentRenderer = false,
    receipts?: UndoReceipts,
): Promise<ArchiveReply> {
    const { hostId, threadId, accountId, userId } = request;
    const target = { hostId, threadId };
    const unavailable = "请在该会话的官方菜单中归档，当前窗口无法核实归档影响";
    const rejected = (message: string): ArchiveReply => ({ status: "rejected", message });
    function check() {
        const auth = load("SPnB");
        if (
            !current() ||
            signal.aborted ||
            scope.get(auth.chatGptAuthenticatedAccountId$) !== accountId ||
            scope.get(auth.chatGptAuthenticatedUserId$) !== userId
        )
            throw new Error("账号或原生连接已变更，请刷新后重试");
    }
    function scheduleTools() {
        const queries = load("qKlE");
        if (currentRenderer) {
            const { F$, uL } = load("Y0tG");
            return { atom: queries.P, heartbeat: F$, canonicalId: uL };
        }
        const { Qj8, JXB } = load("meUz");
        return { atom: queries.Pu, heartbeat: Qj8, canonicalId: JXB };
    }
    async function refreshSchedule() {
        const { atom, heartbeat, canonicalId } = scheduleTools();
        if (!atom || typeof heartbeat !== "function" || typeof canonicalId !== "function")
            throw new Error(unavailable);
        const query = await (scope.get(atom) as Schedules).refetch({ throwOnError: true });
        check();
        const owner = query.data?.fetchedFor;
        if (
            query.status !== "success" ||
            !Array.isArray(query.data?.items) ||
            (owner && (owner.accountId !== accountId || owner.userId !== userId))
        )
            throw new Error(unavailable);
        const task = query.data.items.find(
            (item): item is Schedule =>
                heartbeat(item) &&
                item.status === "ACTIVE" &&
                canonicalId(item.targetThreadId) === threadId,
        );
        if (task && (typeof task.name !== "string" || !task.id)) throw new Error(unavailable);
        return task ? { id: task.id, name: task.name } : null;
    }
    function impact(active: boolean, task: ArchiveImpact["task"]): ArchiveImpact {
        const threads = load("Biv6");
        const metadata = currentRenderer ? threads.Bt : threads.M5;
        const listState = currentRenderer ? threads.hO : threads.ok;
        if (!metadata || !listState) throw new Error(unavailable);
        const view = scope.get(metadata, target) as ThreadView | undefined;
        const row = scope.get(listState, target) as ThreadView | undefined;
        const status = view?.threadRuntimeStatus?.type;
        const summary = row?.summary ?? row;
        const runtime =
            !status || status === "notLoaded" ? summary?.threadRuntimeStatus?.type : status;
        return {
            running: active || runtime === "active",
            turn: row?.latestTurnId ?? null,
            task,
        };
    }
    function confirm(effect: ArchiveImpact) {
        const modals = load("X6Vn");
        const modal = load("nu0B").P;
        const open = currentRenderer ? modals.q : modals.qf;
        const dismiss = currentRenderer ? modals.O : modals.Oo;
        const occupied = currentRenderer ? modals.v : modals.O0;
        if (typeof open !== "function" || typeof dismiss !== "function")
            throw new Error(unavailable);
        if (!modal || !occupied || scope.get(occupied))
            throw new Error("请先处理客户端中已打开的对话框");
        return new Promise<boolean>((resolve) => {
            const close = () => dismiss(scope, modal);
            open(
                scope,
                modal,
                {
                    open: true,
                    isRunning: effect.running,
                    heartbeatAutomationName: effect.task?.name ?? null,
                    onOpenChange: (open: boolean) => {
                        if (!open) close();
                    },
                    onConfirm: () => {
                        resolve(true);
                        close();
                    },
                },
                {
                    onDispose() {
                        signal.removeEventListener("abort", close);
                        resolve(false);
                    },
                },
            );
            signal.addEventListener("abort", close, { once: true });
        });
    }
    async function prepare(active: boolean, interactive: boolean): Promise<ArchiveReply> {
        const before = impact(active, await refreshSchedule());
        if (before.running || before.task) {
            if (!interactive)
                return rejected("此操作需要确认停止执行或移除定时任务，请在桌面客户端归档");
            if (!(await confirm(before))) return rejected("已取消归档");
            check();
        }
        return { status: "approved", impact: before };
    }
    function rejectedWrite(error: unknown) {
        return (
            typeof error === "object" &&
            error &&
            "code" in error &&
            [-32600, -32601, -32602].includes(Number(error.code))
        );
    }
    function message(error: unknown) {
        return error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)
            ? error.message
            : unavailable;
    }
    let sent = false;
    let undoToken: string | undefined;
    try {
        check();
        if (request.action === "read-undo") {
            const read = receipts?.get(request.undoToken);
            const undone = await read?.(request, signal);
            check();
            return undone ? { status: "undone" } : { status: "pending" };
        }
        if (request.action === "prepare") return await prepare(request.active, request.interactive);
        const denied = await write();
        if (denied) return denied;
        check();
        return { status: "done", ...(undoToken && { undoToken }) };
    } catch (error) {
        if (!sent) return rejected(message(error));
        if (rejectedWrite(error)) return rejected("客户端拒绝了操作，请在官方会话中核对权限和状态");
        return { status: "pending" };
    }
    async function restore() {
        const client = load("Dgwo").V(scope, hostId);
        const pins = currentRenderer ? load("ay73")._() : scope.get(load("ay73").XF);
        if (typeof pins !== "boolean" || typeof client.unarchiveConversation !== "function")
            return rejected(unavailable);
        check();
        sent = true;
        await client.unarchiveConversation(threadId, { useAppServerPins: pins });
        return;
    }
    async function write() {
        if (request.action === "restore") return restore();
        if (request.action !== "archive") return rejected(unavailable);
        const currentImpact = impact(request.active, await refreshSchedule());
        if (JSON.stringify(currentImpact) !== JSON.stringify(request.approved))
            return rejected("执行或定时任务已变化，请重新确认归档");
        const archive = load("PupU").Q;
        const feedback = load("H4Rl").W;
        if (typeof archive !== "function" || typeof feedback !== "function")
            return rejected(unavailable);
        check();
        let settle!: (confirmed: boolean) => void;
        const restored = new Promise<boolean>((resolve) => {
            settle = resolve;
        });
        let retried = false;
        sent = true;
        await archive(scope, {
            hostId,
            conversationId: threadId,
            archiveSource: "sidebar_context_menu",
            onUndoSuccess() {
                try {
                    check();
                    settle(true);
                } catch {
                    settle(false);
                }
            },
            onRedoStart() {
                retried = true;
                settle(false);
            },
            onFeedback: (history) =>
                feedback(scope, history, {
                    conversationId: threadId,
                    isSideChat: request.sideChat,
                }),
        });
        if (receipts) {
            check();
            const token = crypto.randomUUID();
            undoToken = token;
            receipts.set(token, async (candidate, source) => {
                if (
                    source !== signal ||
                    candidate.accountId !== accountId ||
                    candidate.userId !== userId ||
                    candidate.hostId !== hostId ||
                    candidate.threadId !== threadId
                )
                    return false;
                const confirmed = await restored;
                check();
                return confirmed && !retried;
            });
            setTimeout(() => {
                receipts.delete(token);
                settle(false);
            }, 15_000);
        }
        return;
    }
}
