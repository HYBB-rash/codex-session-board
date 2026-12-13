import { object } from "../../object.js";
import type { ArchiveTranscript } from "../archive-transcript.js";
import type { CloudActivity, CloudTurnHint, LoadedCloudActivity } from "../cloud-activity.js";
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
import type { HistoryCommand } from "./cloud-history.js";
import type { loadedBranchSignals } from "./cloud-loaded-activity.js";
import { type CloudWrite, type CloudWriteResult, parseCloudWrite } from "./cloud-mutation.js";
import { changeWithClient, nativeProjectOnly } from "./cloud-native-actions.js";
import { watchClientCache } from "./cloud-passive.js";
import type { CloudProjectTargets } from "./cloud-project-actions.js";
import { cloudConversationPath, isLocalCloudDraftId } from "./conversation-route.js";
import { accountKey, type DesktopAccount, isThreadId, isUuid, type ThreadId } from "./identity.js";
import type { DesktopScope } from "./world.js";

type ClientSelection = { saved?: CloudConversation; expectedOrigin?: CloudConversation["origin"] };

export type CloudRequest =
    | { action: "directory"; checkpoint?: CloudDirectoryCheckpoint }
    | { action: "client-probe" }
    | { action: "client-directory"; batch?: true; watch?: string }
    | { action: "projects" }
    | { action: "history"; archived: boolean; offset: number; observe?: true }
    | ({ action: "read"; id: ThreadId; observe?: true; evidence?: true } & ClientSelection)
    | ({ action: "archive-transcript"; id: ThreadId } & ClientSelection)
    | { action: "project-targets"; id: ThreadId }
    | { action: "loaded-activity"; id: ThreadId; hint: CloudTurnHint; waitForTerminal?: true }
    | { action: "submitted-activity"; id: ThreadId; draftId: string }
    | (ClientSelection & {
          action: "open";
          id: ThreadId;
          projectId: string | null;
          boardRoute?: string;
          openAttempt?: string;
      })
    | CloudDraftRequest
    | (CloudWrite & ClientSelection);

export type CloudCommand = DesktopAccount & { kind: "cloud" } & (CloudRequest | HistoryCommand);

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
    const request = parseAction(value);
    const { expectedOrigin } = value;
    if (expectedOrigin === undefined) return request;
    if (expectedOrigin !== null && (typeof expectedOrigin !== "string" || !expectedOrigin.trim()))
        throw new Error("Invalid App cloud conversation origin");
    switch (request.action) {
        case "read":
        case "open":
        case "archive-transcript":
        case "change":
            return { ...request, expectedOrigin };
        default:
            return request;
    }
}

function clientDirectoryRequest(batch: unknown, watch: unknown): CloudRequest {
    return {
        action: "client-directory",
        ...(isUuid(watch) && { watch }),
        ...(batch === true && { batch: true as const }),
    };
}

function parseAction(value: Record<string, unknown>): CloudRequest {
    const { action, id, projectId, boardRoute, openAttempt, draftId, batch, watch } = value;
    switch (action) {
        case "directory":
        case "client-probe":
        case "projects":
            return { action };
        case "client-directory":
            return clientDirectoryRequest(batch, watch);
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
    if (!isLocalCloudDraftId(value)) throw new Error("Invalid App cloud draft ID");
    return value;
}

export const cloudRouteMarkers = ["temporary-chat", "fromChatGptFirstSend", "workTurnVisit", "mv:"];

export function clientRoute(
    module: Record<string, unknown>,
    id: ThreadId,
    projectId: string | null,
) {
    const route = object<"mv">(module)?.mv;
    if (typeof route !== "function") throw new Error("客户端会话路由不可用");
    const path = route(id, projectId ? { gizmoId: projectId } : {});
    const expected = cloudConversationPath(id, projectId);
    if (path !== expected) throw new Error("App 云端会话路由无效");
    return expected;
}

export async function cloudWorld(
    command: Exclude<
        CloudCommand,
        {
            action:
                | "new"
                | "loaded-activity"
                | "submitted-activity"
                | "client-probe"
                | "sync-page"
                | "stop-sync";
        }
    >,
    scope: DesktopScope,
    resolve: (markers: string[]) => Record<string, unknown>,
    current: () => void,
    navigate: (path: string, route?: string) => Promise<unknown>,
    catalog?: ClientCatalog,
    online = () => navigator.onLine,
    visible?: () => { id: ThreadId; activity: LoadedCloudActivity | null } | undefined,
    branches?: ReturnType<typeof loadedBranchSignals>,
) {
    if (command.action === "project-targets") throw new Error(nativeProjectOnly);
    const load = async () => {
        const observer =
            typeof window !== "undefined" &&
            watchClientCache(
                window,
                scope.queryClient,
                accountKey(command),
                command.action === "client-directory" ? command.watch : undefined,
                branches?.watch,
            );
        const client = observer
            ? { getQueryCache: () => ({ getAll: observer.queries }) }
            : scope.queryClient;
        const data = await readClientData(
            catalog,
            client,
            command,
            current,
            online,
            observer ? observer.memory : undefined,
        );
        if (data.directory.coverage === "local") {
            if (branches) data.observeBackground(branches.check);
            data.observeVisible(visible?.());
        }
        current();
        return data;
    };
    if (command.action === "change")
        return changeWithClient(
            command,
            scope,
            resolve,
            async () => (await load()).read(command.id, command.expectedOrigin, command.saved),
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
            return data.transcript(command.id, command.expectedOrigin);
        case "read":
            return data.read(command.id, command.expectedOrigin, command.saved);
    }
    const row = data.read(command.id, command.expectedOrigin, command.saved);
    if (row.archived || row.projectId !== command.projectId) throw new Error(waitingForClient);
    const path = clientRoute(resolve(cloudRouteMarkers), command.id, command.projectId);
    current();
    await navigate(path, command.boardRoute);
    current();
    return null;
}
