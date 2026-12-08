import { isCloudProjectId } from "../cloud-directory.js";
import {
    boardNewConversation,
    cloudDraftConversation,
    cloudDraftProject,
    isCloudDraftId,
} from "./conversation-route.js";
import { isThreadId } from "./identity.js";
import type { DesktopScope } from "./world.js";

export const cloudGeneration = "data-codex-enhancer-cloud-generation";
export const cloudPage = "data-codex-enhancer-cloud-page";

export type CloudDraftTarget =
    | { mode: "chat"; projectId: string | null }
    | { mode: "work"; projectId: null };

export type CloudDraftRequest = CloudDraftTarget & {
    action: "new";
    pageId: string;
    generation: string;
    boardRoute?: string;
};

export function parseCloudDraftTarget(mode: unknown, projectId: unknown): CloudDraftTarget {
    if (mode === "chat" && (projectId === null || isCloudProjectId(projectId)))
        return { mode, projectId };
    if (mode === "work" && projectId === null) return { mode, projectId };
    throw new Error("云端会话的新建位置无效");
}

export function parseCloudDraft(input: Record<string, unknown>): CloudDraftRequest {
    const { mode, projectId, pageId, generation, boardRoute } = input;
    if (
        !isThreadId(pageId) ||
        !isThreadId(generation) ||
        (boardRoute !== undefined && !isThreadId(boardRoute))
    )
        throw new Error("云端看板的新建请求已失效");
    return {
        action: "new",
        ...parseCloudDraftTarget(mode, projectId),
        pageId,
        generation,
        ...(boardRoute && { boardRoute }),
    };
}

export function requireCloudPage(pageId: string, generation: string): Element {
    const panel = document.querySelector(`[${cloudPage}="${pageId}"]`);
    if (panel?.getAttribute(cloudGeneration) !== generation)
        throw new Error("云端看板已停用或工作区已变更");
    return panel;
}

export const nativeNewConversationMarkers = [
    "startNewConversation:",
    "defaultCloudEnvironment",
    "default_new_chats_to_work",
];

type NativeCloudComposer = (
    scope: DesktopScope,
    options: {
        activeProject: null;
        codexAppMode: CloudDraftTarget["mode"];
        freshDraft: true;
        chatGptProjectId: string | null;
        onFreshChatDraftCreated(id: unknown): void;
    },
) => unknown;

export function openCloudComposer(
    draft: CloudDraftRequest,
    scope: DesktopScope,
    resolve: (markers: string[]) => Record<string, unknown>,
    current: () => void,
    navigate: (route: string | undefined, start: () => unknown) => Promise<unknown>,
) {
    const { startNewConversation: start } = resolve(nativeNewConversationMarkers);
    if (typeof start !== "function") throw new Error("此 App 构建未提供云端输入页入口");
    current();
    const panel = requireCloudPage(draft.pageId, draft.generation);
    const popup = panel.querySelector(`[${boardNewConversation}]`);
    if (!popup) throw new Error("原看板的新建会话浮层已关闭");
    return navigate(draft.boardRoute, () =>
        (start as NativeCloudComposer)(scope, {
            activeProject: null,
            codexAppMode: draft.mode,
            freshDraft: true,
            chatGptProjectId: draft.projectId,
            onFreshChatDraftCreated(id) {
                if (!isCloudDraftId(id)) return;
                popup.setAttribute(cloudDraftConversation, id);
                if (draft.projectId) popup.setAttribute(cloudDraftProject, draft.projectId);
            },
        }),
    );
}
