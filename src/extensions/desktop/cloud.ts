import { object } from "../../object.js";
import type { ArchiveTranscript } from "../archive-transcript.js";
import type { CloudActivity, CloudTurnHint } from "../cloud-activity.js";
import {
    type CloudConversation,
    type CloudDirectoryCheckpoint,
    type CloudDirectoryScan,
    type CloudHistoryWindow,
    type CloudProject,
    isCloudProjectId,
} from "../cloud-directory.js";
import type { ClientCatalog } from "./cloud-client-catalog.js";
import { type ClientDirectory, readClientData, waitingForClient } from "./cloud-client-data.js";
import type { CloudClientProbe } from "./cloud-client-probe.js";
import { type CloudDraftRequest, parseCloudDraft } from "./cloud-composer.js";
import { type CloudWrite, type CloudWriteResult, parseCloudWrite } from "./cloud-mutation.js";
import { changeWithClient, nativeProjectOnly } from "./cloud-native-actions.js";
import type { CloudProjectTargets } from "./cloud-project-actions.js";
import { cloudConversationPath, isCloudDraftId } from "./conversation-route.js";
import { type DesktopAccount, isThreadId, isUuid, type ThreadId } from "./identity.js";
import type { DesktopScope } from "./world.js";

export type CloudRequest =
    | { action: "directory"; checkpoint?: CloudDirectoryCheckpoint }
    | { action: "client-probe" }
    | { action: "client-directory" }
    | { action: "projects" }
    | { action: "history"; archived: boolean; offset: number; observe?: true }
    | { action: "read"; id: ThreadId; observe?: true; evidence?: true }
    | { action: "archive-transcript"; id: ThreadId }
    | { action: "project-targets"; id: ThreadId }
    | { action: "loaded-activity"; id: ThreadId; hint: CloudTurnHint; waitForTerminal?: true }
    | { action: "submitted-activity"; id: ThreadId; draftId: string }
    | {
          action: "open";
          id: ThreadId;
          projectId: string | null;
          boardRoute?: string;
          openAttempt?: string;
      }
    | CloudDraftRequest
    | CloudWrite;

export type CloudCommand = DesktopAccount & { kind: "cloud" } & CloudRequest;

export interface CloudReplies {
    directory: CloudDirectoryScan;
    "client-probe": CloudClientProbe;
    "client-directory": ClientDirectory;
    projects: CloudProject[];
    history: CloudHistoryWindow;
    read: CloudConversation;
    "archive-transcript": { row: CloudConversation; transcript: ArchiveTranscript };
    "project-targets": CloudProjectTargets;
    "loaded-activity": CloudActivity | null;
    "submitted-activity": CloudActivity | null;
    open: null;
    change: CloudWriteResult;
    new: null;
}

function parseCloudHistory({ archived, offset, observe }: Record<string, unknown>): CloudRequest {
    if (
        typeof archived !== "boolean" ||
        typeof offset !== "number" ||
        !Number.isSafeInteger(offset) ||
        offset < 0
    )
        throw new Error("Invalid App cloud history window");
    return {
        action: "history",
        archived,
        offset,
        ...(observe === true && { observe: true as const }),
    };
}

function parseLoadedTurnHint(value: unknown): CloudTurnHint {
    const hint = object<"turnId" | "terminal">(value);
    if (!isUuid(hint?.turnId) || typeof hint?.terminal !== "boolean")
        throw new Error("Invalid App cloud turn hint");
    return { turnId: hint.turnId, terminal: hint.terminal };
}

function parseLoadedActivity(id: ThreadId, value: Record<string, unknown>): CloudRequest {
    const { hint: raw, waitForTerminal } = value;
    const hint = parseLoadedTurnHint(raw);
    return {
        action: "loaded-activity",
        id,
        hint,
        ...(hint.terminal && waitForTerminal === true && { waitForTerminal: true as const }),
    };
}

function parseCloudRead(
    id: ThreadId,
    { observe, evidence }: Record<string, unknown>,
): CloudRequest {
    return {
        action: "read",
        id,
        ...(observe === true && { observe: true as const }),
        ...(evidence === true && { evidence: true as const }),
    };
}

export function parseCloudRequest(value: Record<string, unknown>): CloudRequest {
    const { action, id, projectId, boardRoute, openAttempt, draftId } = value;
    switch (action) {
        case "directory":
        case "client-probe":
        case "client-directory":
        case "projects":
            return { action };
        case "history":
            return parseCloudHistory(value);
        case "new":
            return parseCloudDraft(value);
    }
    if (!isThreadId(id)) throw new Error("Invalid App cloud conversation ID");
    if (action === "read") return parseCloudRead(id, value);
    switch (action) {
        case "archive-transcript":
        case "project-targets":
            return { action, id };
    }
    if (action === "loaded-activity") return parseLoadedActivity(id, value);
    if (action === "submitted-activity") return { action, id, draftId: parseLoadedDraft(draftId) };
    if (action === "change") return parseCloudWrite(id, value);
    if (
        action !== "open" ||
        (projectId !== null && !isCloudProjectId(projectId)) ||
        (boardRoute !== undefined && !isThreadId(boardRoute)) ||
        (openAttempt !== undefined && !isUuid(openAttempt))
    )
        throw new Error("Invalid App cloud navigation");
    return {
        action,
        id,
        projectId,
        ...(boardRoute !== undefined && { boardRoute }),
        ...(openAttempt !== undefined && { openAttempt }),
    };
}

function parseLoadedDraft(value: unknown) {
    if (!isCloudDraftId(value) || isThreadId(value)) throw new Error("Invalid App cloud draft ID");
    return value;
}

function entry<Fn>(module: Record<string, unknown>, key: string): Fn {
    const candidate = module[key];
    if (typeof candidate !== "function") throw new Error("此 App 构建的云端会话入口不可用");
    return candidate as Fn;
}

export async function cloudWorld(
    command: Exclude<
        CloudCommand,
        { action: "new" | "loaded-activity" | "submitted-activity" | "client-probe" }
    >,
    scope: DesktopScope,
    resolve: (markers: string[]) => Record<string, unknown>,
    current: () => void,
    navigate: (path: string, route?: string) => Promise<unknown>,
    catalog?: ClientCatalog,
    online = () => navigator.onLine,
) {
    if (command.action === "project-targets") throw new Error(nativeProjectOnly);
    const load = () => readClientData(catalog, scope.queryClient, command, current, online);
    if (command.action === "change")
        return changeWithClient(
            command,
            scope,
            resolve,
            async () => (await load()).read(command.id),
            current,
        );
    const data = await load();
    current();
    switch (command.action) {
        case "client-directory":
        case "directory":
            return data.directory;
        case "projects":
            return data.directory.projects;
        case "history":
            return {
                rows: data.directory.conversations
                    .filter((row) => row.archived === command.archived)
                    .slice(command.offset),
                nextOffset: null,
            };
        case "archive-transcript":
            return data.transcript(command.id);
        case "read":
            return data.read(command.id);
    }
    const row = data.read(command.id);
    if (row.archived || row.projectId !== command.projectId || !row.activity?.phase)
        throw new Error(waitingForClient);
    const route = entry<(id: string, input: { gizmoId?: string }) => string>(
        resolve(['"/c/:conversationId"', '"/g/:gizmoId/c/:conversationId"', "mv:function"]),
        "mv",
    );
    const path = route(command.id, command.projectId ? { gizmoId: command.projectId } : {});
    const expected = cloudConversationPath(command.id, command.projectId);
    if (path !== expected) throw new Error("App 云端会话路由无效");
    current();
    await navigate(path, command.boardRoute);
    current();
    return null;
}
