import { object } from "../../object.js";
import type { CloudConversation } from "../cloud-directory.js";
import type { DesktopAccount, ThreadId } from "./identity.js";
import type { DesktopScope } from "./world.js";

interface Feedback {
    optimistic: false;
    onManualArchiveSuccess(): void;
    onArchiveUndoSuccess(): void;
}

export interface ArchiveModule {
    q?(scope: DesktopScope, id: ThreadId, options: Feedback): void;
    Vv?(scope: DesktopScope, id: ThreadId): unknown;
    Ad?(scope: DesktopScope, id: ThreadId): boolean;
    oi?: { value: boolean };
    V6?: { value: string };
    Kw?: { value: string };
    MS?: { value: boolean };
    eZ?(row: object, user: string, mapped: boolean): boolean;
}

export const feedbackMarkers = [
    '"archiveChatgptConversationWithFeedback.undoArchive.unarchiveError"',
    "onManualArchiveSuccess",
    "onArchiveUndoSuccess",
];
const unavailable = "客户端归档入口不可用，请打开此会话并使用官方菜单";

export function clientArchive(
    scope: DesktopScope,
    resolve: (markers: string[]) => ArchiveModule,
    { Ad, V6, oi }: ArchiveModule,
    owner: DesktopAccount,
    row: CloudConversation,
) {
    const { id, projectId } = row;
    const { q } = resolve(feedbackMarkers);
    const { Vv } = resolve(["Vv:", "renameActiveChatGptConversation:"]);
    const { eZ } = resolve(["is_temporary_chat", "owner?.user_id", "eZ:"]);
    const { Kw, MS } = resolve([
        "chatGptAuthenticatedAccountId$:()=>",
        "chatGptAuthenticatedUserId$:()=>",
    ]);
    if (!q || !Ad || !V6 || !Vv || !eZ || !Kw || !MS) throw new Error(unavailable);
    const cached = archiveCandidate(Vv(scope, id), row, owner);
    if (row.storedOnly && !cached)
        throw new Error("请在官方客户端打开此会话，重新核实访问资格后归档");
    if (!eZ(cached ?? { id }, scope.get(Kw), scope.get(MS)))
        throw new Error("请使用会话所有者账号，临时会话无法归档");
    const lock = scope.get(V6, projectId?.startsWith("g-p-") ? projectId : undefined);
    if (
        lock === "locked" ||
        (Array.isArray(cached?.context_scopes) && cached.context_scopes.includes("LOCKED_CHATS"))
    )
        throw new Error("会话已锁定，请在客户端解锁后重试");
    if (lock !== "regular" && lock !== "unknown") throw new Error(unavailable);
    if (!Ad(scope, id)) throw new Error("客户端正在处理此会话，请稍后再试");
    return () =>
        new Promise<"archived" | "undone" | "pending">((finish, reject) => {
            let stop: (() => void) | undefined;
            let idle: ReturnType<typeof setTimeout> | undefined;
            const timeout = setTimeout(() => settle("pending"), 10000);
            function settle(result: "archived" | "undone" | "pending") {
                clearTimeout(timeout);
                clearTimeout(idle);
                stop?.();
                finish(result);
            }
            try {
                q(scope, id, {
                    optimistic: false,
                    onManualArchiveSuccess: () => settle("archived"),
                    onArchiveUndoSuccess: () => settle("undone"),
                });
                if (oi && !Ad(scope, id))
                    stop = scope.watch?.(({ get }) => {
                        if (get(oi, id)) return;
                        idle ??= setTimeout(() => settle("pending"), 0);
                    });
            } catch (error) {
                clearTimeout(timeout);
                reject(error);
            }
        });
}

function archiveCandidate(
    value: unknown,
    { id, origin, projectId }: CloudConversation,
    owner: DesktopAccount,
) {
    const cached = object<
        | "conversation_id"
        | "id"
        | "workspace_id"
        | "conversation_origin"
        | "gizmo_id"
        | "is_archived"
        | "is_deleted"
        | "is_accessible"
        | "is_read_only"
        | "context_scopes"
    >(value);
    if (
        cached &&
        ((cached.conversation_id ?? cached.id) !== id ||
            (cached.workspace_id != null && cached.workspace_id !== owner.accountId) ||
            cached.conversation_origin !== origin ||
            (cached.gizmo_id ?? null) !== projectId ||
            cached.is_archived ||
            cached.is_deleted ||
            cached.is_accessible === false ||
            cached.is_read_only)
    )
        throw new Error("客户端会话身份或访问资格已变更，请刷新后重试");
    return cached;
}
