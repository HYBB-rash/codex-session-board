import { object } from "../../object.js";
import { type CloudConversation, type CloudProject, isCloudProjectId } from "../cloud-directory.js";
import { writableCloudOrigin } from "./cloud-mutation.js";
import type { ThreadId } from "./identity.js";
import type { DesktopScope } from "./world.js";

export interface CloudProjectTargets {
    current: string | null;
    projects: CloudProject[];
    canRemove: boolean;
}

type Resolve = (markers: string[]) => Record<string, unknown>;

interface NativeConversation {
    id: ThreadId;
    gizmo_id: string | null;
    conversation_origin: string | null;
}

const moveAction = "move-chatgpt-conversation-to-project";
const removeAction = "remove-chatgpt-conversation-from-project";

function enabledAction(value: unknown) {
    const entry = object<"id" | "enabled" | "submenu" | "messageValues">(value);
    return entry?.enabled === true ? entry : undefined;
}

function cloudProjectTargets(current: string | null, entries: unknown): CloudProjectTargets {
    const actions = Array.isArray(entries) ? entries.map(enabledAction) : [];
    const move = actions.find((entry) => entry?.id === moveAction);
    const submenu = Array.isArray(move?.submenu) ? move.submenu : [];
    const projects = new Map<string, CloudProject>();
    const prefix = `${moveAction}:`;
    for (const value of submenu) {
        const entry = enabledAction(value);
        if (typeof entry?.id !== "string" || !entry.id.startsWith(prefix)) continue;
        const id = entry.id.slice(prefix.length);
        const title = object<"projectName">(entry.messageValues)?.projectName;
        if (isCloudProjectId(id) && id !== current && typeof title === "string" && title.trim())
            projects.set(id, { id, title: title.trim() });
    }
    return {
        current,
        projects: [...projects.values()],
        canRemove: current !== null && actions.some((entry) => entry?.id === removeAction),
    };
}

export async function readCloudProjectTargets(
    scope: DesktopScope,
    resolve: Resolve,
    row: CloudConversation,
    current: () => void,
) {
    const { id, projectId, origin } = row;
    if (row.archived || !writableCloudOrigin(origin)) return cloudProjectTargets(projectId, []);
    const menu = resolve(["move_conversation_to_snorlax_error", moveAction, "mJ:function"]);
    const { xE: prefetch, mJ: options } = menu;
    const { chatGptConversationQueryById$: detail } = resolve([
        "chatGptConversationQueryById$:()=>",
    ]);
    const query = (
        scope as DesktopScope & {
            query?: { getOrFetch(key: unknown, id: ThreadId): Promise<unknown> };
        }
    ).query;
    if (
        !detail ||
        !query?.getOrFetch ||
        typeof prefetch !== "function" ||
        typeof options !== "function"
    )
        throw new Error("此 App 构建未提供云端项目调整入口");
    const thread: NativeConversation = { id, gizmo_id: projectId, conversation_origin: origin };
    const response = await query.getOrFetch(detail, id);
    current();
    const existing = object<"conversation_id" | "gizmo_id" | "conversation_origin">(
        object<"data">(response)?.data ?? response,
    );
    if (
        existing?.conversation_id !== id ||
        (existing.gizmo_id ?? null) !== projectId ||
        (existing.conversation_origin ?? null) !== origin
    )
        throw new Error("App 中的会话资料仍在更新，请重新打开项目选择");
    await prefetch(scope, thread);
    current();
    return cloudProjectTargets(projectId, options(scope, thread, false, undefined));
}
