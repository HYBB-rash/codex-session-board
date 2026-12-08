import {
    type CloudConversation,
    type CloudDirectory,
    type CloudDirectoryReader,
    type CloudProject,
    cloudConversation,
    isCloudProjectId,
    readCloudDirectory,
} from "../cloud-directory.js";
import { type DesktopAccount, isThreadId, type ThreadId } from "./identity.js";
import type { DesktopScope } from "./world.js";

export type CloudRequest =
    | { action: "directory" }
    | { action: "read"; id: ThreadId }
    | { action: "open"; id: ThreadId; projectId: string | null; boardRoute?: string };

export type CloudCommand = DesktopAccount & { kind: "cloud" } & CloudRequest;

export interface CloudReplies {
    directory: CloudDirectory;
    read: CloudConversation;
    open: null;
}

export function parseCloudRequest(value: Record<string, unknown>): CloudRequest {
    const { action, id, projectId, boardRoute } = value;
    if (action === "directory") return { action };
    if (!isThreadId(id)) throw new Error("Invalid App cloud conversation ID");
    if (action === "read") return { action, id };
    if (
        action !== "open" ||
        (projectId !== null && !isCloudProjectId(projectId)) ||
        (boardRoute !== undefined && !isThreadId(boardRoute))
    )
        throw new Error("Invalid App cloud navigation");
    return { action, id, projectId, ...(boardRoute !== undefined && { boardRoute }) };
}

interface NativeProjectList {
    refetch(): Promise<{
        error?: unknown;
        data?: {
            unverifiedProjectIds?: unknown[];
            pages: {
                cursor?: string | null;
                items: { gizmo: { gizmo: { id: unknown; display?: { name?: string } } } }[];
            }[];
        };
    }>;
}

function entry<Fn>(module: Record<string, unknown>, key: string): Fn {
    const candidate = module[key];
    if (typeof candidate !== "function") throw new Error("此 App 构建的云端会话入口不可用");
    return candidate as Fn;
}

function cloudReader(
    scope: DesktopScope,
    resolve: (markers: string[]) => Record<string, unknown>,
    current: () => void,
): CloudDirectoryReader {
    const list = entry<
        (
            context: DesktopScope,
            filter: object,
            signal: AbortSignal,
        ) => ReturnType<CloudDirectoryReader["history"]>
    >(resolve(['"history-list"', 'safeGet("/conversations"', "Mj:async function"]), "Mj");
    const { Sr } = resolve(['"chatgpt-projects"', '"/gizmos/snorlax/sidebar"', "Sr:()=>"]);
    const page = entry<(options: object) => ReturnType<CloudDirectoryReader["projectPage"]>>(
        resolve(['"chatgpt-project-conversations"', '"/gizmos/{gizmo_id}/conversations"', "Pb:"]),
        "Pb",
    );
    return {
        history(archived, offset) {
            return list(
                scope,
                {
                    hide_snorlax: false,
                    is_archived: archived,
                    limit: 100,
                    offset,
                    order: "updated",
                },
                AbortSignal.timeout(12000),
            );
        },
        async projects(): Promise<CloudProject[]> {
            if (!Sr) throw new Error("App 云端项目目录不可用");
            const query = scope.get(Sr as { value: NativeProjectList });
            const { data, error } = await query.refetch();
            current();
            if (
                error ||
                !data?.pages.length ||
                data.pages.at(-1)?.cursor != null ||
                data.unverifiedProjectIds?.length
            )
                throw new Error("App 云端项目目录未核对完整");
            return data.pages.flatMap(({ items }) =>
                items.map(({ gizmo: { gizmo } }) => {
                    if (!isCloudProjectId(gizmo.id)) throw new Error("App 云端项目 ID 无效");
                    return { id: gizmo.id, title: gizmo.display?.name?.trim() || "未命名项目" };
                }),
            );
        },
        projectPage(projectId, cursor) {
            return page({
                cursor,
                limit: 50,
                ownedOnly: false,
                projectId,
                signal: AbortSignal.timeout(12000),
            });
        },
        current,
    };
}

export async function cloudWorld(
    command: CloudCommand,
    scope: DesktopScope,
    resolve: (markers: string[]) => Record<string, unknown>,
    current: () => void,
    navigate: (path: string, route?: string) => Promise<unknown>,
) {
    if (command.action === "directory")
        return readCloudDirectory(cloudReader(scope, resolve, current));
    if (command.action === "read") {
        const exact = entry<(id: string, options: object) => Promise<unknown>>(
            resolve([
                'safeGet("/conversation/{conversation_id}"',
                "include_model_switcher_metadata:!1",
                "C:function",
            ]),
            "C",
        );
        const { accountId, userId } = command;
        const row = cloudConversation(
            await exact(command.id, {
                expectedIdentity: { accountId, userId },
                signal: AbortSignal.timeout(12000),
            }),
            true,
        );
        current();
        if (row.id !== command.id) throw new Error("App 云端会话回执不一致");
        return row;
    }
    const route = entry<(id: string, input: { gizmoId?: string }) => string>(
        resolve(['"/c/:conversationId"', '"/g/:gizmoId/c/:conversationId"', "mv:function"]),
        "mv",
    );
    const path = route(command.id, command.projectId ? { gizmoId: command.projectId } : {});
    const expected = command.projectId
        ? `/g/${command.projectId}/c/${command.id}`
        : `/c/${command.id}`;
    if (path !== expected) throw new Error("App 云端会话路由无效");
    current();
    await navigate(path, command.boardRoute);
    current();
    return null;
}
