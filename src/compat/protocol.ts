import { activePlacement } from "../extensions/placement.js";
import { object } from "../object.js";

export const retiredRequest = "独立待办已退役，请更新客户端后使用会话操作";

export function retiredPriority(value: unknown) {
    const input = object<"kind" | "recordKey">(value);
    return (
        input?.kind === "todo" ||
        (typeof input?.recordKey === "string" && input.recordKey.startsWith("todo."))
    );
}

function legacyCard(value: unknown) {
    const card = object<"priorityRevision" | "state">(value);
    return (
        retiredPriority(card?.priorityRevision) ||
        (card?.state != null && !activePlacement(card.state))
    );
}

function legacySnapshot(result: unknown) {
    const view = object<
        | "states"
        | "columnSorts"
        | "recentReplyColumns"
        | "sessions"
        | "archivedSessions"
        | "recoveringSessions"
    >(result);
    if (!view) return false;
    if (
        Object.keys(view).some((name) => /^(todo|taskSidebar$|legacyMode$|fourColumns$)/.test(name))
    )
        return true;
    for (const states of [view.states, view.columnSorts, view.recentReplyColumns])
        if (Object.keys(object(states) ?? {}).some((key) => !activePlacement(key))) return true;
    return [view.sessions, view.archivedSessions, view.recoveringSessions].some(
        (cards) => Array.isArray(cards) && cards.some(legacyCard),
    );
}

export function publicResult(path: string, value: unknown) {
    const invalid = (path === "/api/sessions" || path === "/api/refresh") && legacySnapshot(value);
    if (
        invalid ||
        (path === "/api/state" && legacyCard(object<"session">(value)?.session)) ||
        (path === "/api/ssh-setup" && object<"state">(value)?.state !== undefined)
    )
        throw new Error("看板版本不兼容，请更新并重新打开增强窗口");
    return value;
}
