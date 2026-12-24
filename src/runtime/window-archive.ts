import type {
    ArchiveImpact,
    ArchiveOperation,
    ArchiveReply,
    ArchiveTask,
} from "../extensions/desktop/archive-operation.js";
import type { DesktopAccount } from "../extensions/desktop/identity.js";
import type { ArchiveWindowDiagnostic } from "../i18n/wire/archiveWindow.js";

type Scope = { get(atom: unknown, key?: string | { hostId: string; threadId: string }): unknown };
type Schedule = {
    id: unknown;
    name: unknown;
    status: unknown;
    targetThreadId: unknown;
    remoteHost?: { id: unknown } | null;
};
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
    (key: "nxKn"): { y: unknown };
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
    isError?: boolean;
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
    scheduleMode: "legacy" | "scoped" | "counted" = currentRenderer ? "scoped" : "legacy",
): Promise<ArchiveReply> {
    const { hostId, threadId, accountId, userId } = request;
    const target = { hostId, threadId };
    const scopedSchedules = scheduleMode !== "legacy";
    const countedSchedules = scheduleMode === "counted";
    const unavailable =
        "请在该会话的官方菜单中归档，当前窗口无法核实归档影响" satisfies ArchiveWindowDiagnostic;
    const refusal = Symbol();
    const refuse = (message: ArchiveWindowDiagnostic) =>
        Object.assign(new Error(message), { [refusal]: true });
    function message(error: unknown) {
        return error instanceof Error && refusal in error ? error.message : unavailable;
    }
    const rejected = (message: string): ArchiveReply => ({ status: "rejected", message });
    function check() {
        const auth = load("SPnB");
        if (
            !current() ||
            signal.aborted ||
            scope.get(auth.chatGptAuthenticatedAccountId$) !== accountId ||
            scope.get(auth.chatGptAuthenticatedUserId$) !== userId
        )
            throw refuse("账号或原生连接已变更，请刷新后重试" satisfies ArchiveWindowDiagnostic);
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
    function sameHost(remoteHost: Schedule["remoteHost"]) {
        if (!scopedSchedules) return true;
        if (remoteHost == null) return hostId === "local";
        if (typeof remoteHost.id !== "string" || !remoteHost.id) throw new Error(unavailable);
        return remoteHost.id === hostId;
    }
    function attachedTask(
        item: Schedule,
        canonicalId: (id: string) => string,
    ): ArchiveTask | undefined {
        const { id, name, status, targetThreadId, remoteHost } = item;
        if (status === "DELETED" || (!scopedSchedules && status !== "ACTIVE")) return;
        if (typeof targetThreadId !== "string" || !targetThreadId) throw new Error(unavailable);
        if (canonicalId(targetThreadId) !== threadId || !sameHost(remoteHost)) return;
        if (
            (status !== "ACTIVE" && status !== "PAUSED") ||
            typeof id !== "string" ||
            !id ||
            typeof name !== "string"
        )
            throw new Error(unavailable);
        return { id, name, status };
    }
    function scheduledTasks(items: unknown[], tools: ReturnType<typeof scheduleTools>) {
        const tasks = items.flatMap((item) => {
            if (tools.heartbeat(item)) {
                const task = attachedTask(item, tools.canonicalId);
                return task ? [task] : [];
            }
            if (
                scopedSchedules &&
                (!item || typeof item !== "object" || !("kind" in item) || item.kind !== "cron")
            ) {
                throw new Error(unavailable);
            }
            return [];
        });
        if (
            (!countedSchedules && tasks.length > 1) ||
            new Set(tasks.map(({ id }) => id)).size !== tasks.length
        )
            throw new Error(unavailable);
        return tasks.sort((a, b) => a.id.localeCompare(b.id));
    }
    async function refreshSchedule() {
        const tools = scheduleTools();
        if (
            !tools.atom ||
            typeof tools.heartbeat !== "function" ||
            typeof tools.canonicalId !== "function"
        )
            throw new Error(unavailable);
        const query = await (scope.get(tools.atom) as Schedules).refetch({ throwOnError: true });
        check();
        const owner = query.data?.fetchedFor;
        const verified = owner
            ? owner.accountId === accountId && owner.userId === userId
            : !scopedSchedules;
        if (
            query.status !== "success" ||
            query.isError ||
            !Array.isArray(query.data?.items) ||
            !verified
        )
            throw new Error(unavailable);
        return scheduledTasks(query.data.items, tools);
    }
    function loading() {
        if (!countedSchedules) return false;
        const activity = load("nxKn").y;
        if (!activity) throw new Error(unavailable);
        const { status } = scope.get(activity, target) as { status: unknown };
        if (status === "loading") return true;
        if (status === "idle" || status === "error") return false;
        throw new Error(unavailable);
    }
    function impact(active: boolean, tasks: ArchiveImpact["tasks"]): ArchiveImpact {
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
            running: active || runtime === "active" || loading(),
            turn: row?.latestTurnId ?? null,
            tasks,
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
            throw refuse("请先处理客户端中已打开的对话框" satisfies ArchiveWindowDiagnostic);
        return new Promise<boolean>((resolve) => {
            const close = () => dismiss(scope, modal);
            open(
                scope,
                modal,
                {
                    open: true,
                    isRunning: effect.running,
                    heartbeatAutomationName:
                        effect.tasks.length === 1 ? effect.tasks[0]?.name : null,
                    ...(countedSchedules && {
                        heartbeatAutomationCount: effect.tasks.length,
                        scheduleUnknown: false,
                    }),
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
        if (before.running || before.tasks.length) {
            if (!interactive)
                return rejected(
                    "此操作需要确认停止执行或移除定时任务，请在桌面客户端归档" satisfies ArchiveWindowDiagnostic,
                );
            if (!(await confirm(before)))
                return rejected("已取消归档" satisfies ArchiveWindowDiagnostic);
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
        if (request.action === "restore" && rejectedWrite(error))
            return rejected(
                "客户端拒绝了操作，请在官方会话中核对权限和状态" satisfies ArchiveWindowDiagnostic,
            );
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
            return rejected(
                "执行或定时任务已变化，请重新确认归档" satisfies ArchiveWindowDiagnostic,
            );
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
        const options: Parameters<typeof archive>[1] = {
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
        };
        sent = true;
        try {
            await archive(scope, options);
        } catch {
            check();
            return rejected("归档会话失败" satisfies ArchiveWindowDiagnostic);
        }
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
