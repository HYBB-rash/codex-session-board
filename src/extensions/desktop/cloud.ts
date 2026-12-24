import { cloudIssue } from "../../i18n/wire/cloud.js";
import { object } from "../../object.js";
import type { ArchiveTranscript } from "../archive-transcript.js";
import type { CloudActivity, CloudTurnHint } from "../cloud-activity.js";
import { type CloudConversation, isCloudProjectId } from "../cloud-directory.js";
import { type ArchiveFactCommand, nativeUndo, pendingArchiveFact } from "./cloud-archive.js";
import type { ClientCatalog } from "./cloud-client-catalog.js";
import {
    type ClientDirectory,
    readClientData,
    type VisibleTurn,
    waitingForClient,
} from "./cloud-client-data.js";
import type { CloudClientProbe } from "./cloud-client-probe.js";
import { type CloudDraftRequest, parseCloudDraft } from "./cloud-composer.js";
import type { HistoryCommand } from "./cloud-history.js";
import type { loadedBranchSignals } from "./cloud-loaded-activity.js";
import { type CloudWrite, type CloudWriteResult, parseCloudWrite } from "./cloud-mutation.js";
import { changeWithClient, nativeCloudMarkers } from "./cloud-native-actions.js";
import { watchClientCache } from "./cloud-passive.js";
import { cloudConversationPath, isLocalCloudDraftId } from "./conversation-route.js";
import { accountKey, type DesktopAccount, isThreadId, isUuid, type ThreadId } from "./identity.js";
import type { DesktopScope } from "./world.js";

type ClientSelection = { saved?: CloudConversation; expectedOrigin?: CloudConversation["origin"] };

export type CloudRequest =
    | { action: "client-probe" }
    | { action: "observed-blocker"; id: ThreadId; watch: string }
    | { action: "client-directory"; batch?: true; watch?: string }
    | ({
          action: "read";
          id: ThreadId;
          observe?: true;
          evidence?: true;
          archiveVisit?: string;
      } & ClientSelection)
    | ({ action: "archive-transcript"; id: ThreadId } & ClientSelection)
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

export type CloudCommand = DesktopAccount & { kind: "cloud" } & (
        | CloudRequest
        | HistoryCommand
        | ArchiveFactCommand
    );

export interface CloudReplies {
    "client-probe": CloudClientProbe;
    "observed-blocker": null;
    "client-directory": ClientDirectory;
    read: CloudConversation;
    "archive-transcript": { row: CloudConversation; transcript: ArchiveTranscript };
    "loaded-activity": CloudActivity | null;
    "submitted-activity": CloudActivity | null;
    open: null;
    change: CloudWriteResult;
    new: null;
}

function parseLoadedTurnHint(value: unknown): CloudTurnHint {
    const hint = object<"turnId" | "terminal">(value);
    if (!isUuid(hint?.turnId) || typeof hint?.terminal !== "boolean")
        throw new Error(cloudIssue.turnHint);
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
    { observe, evidence, archiveVisit }: Record<string, unknown>,
): CloudRequest {
    if (archiveVisit !== undefined && !isUuid(archiveVisit)) throw Error(cloudIssue.archiveVisit);
    return {
        action: "read",
        id,
        ...(isUuid(archiveVisit) && { archiveVisit }),
        ...(observe === true && { observe: true as const }),
        ...(evidence === true && { evidence: true as const }),
    };
}

export function parseCloudRequest(value: Record<string, unknown>): CloudRequest {
    const { sidebarArchive, action } = value;
    if (sidebarArchive !== undefined && action !== "change")
        throw new Error(cloudIssue.sidebarChange);
    const request = parseAction(value);
    if (request.action === "change" && request.sidebarArchive !== undefined) return request;
    const { expectedOrigin } = value;
    if (expectedOrigin === undefined) return request;
    if (expectedOrigin !== "tpp") throw new Error(cloudIssue.invalidOrigin);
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

function observedBlocker(id: ThreadId, watch: unknown): CloudRequest {
    if (!isUuid(watch)) throw new Error(cloudIssue.observer);
    return { action: "observed-blocker", id, watch };
}

function parseAction(value: Record<string, unknown>): CloudRequest {
    const { action, id, projectId, boardRoute, openAttempt, draftId, batch, watch } = value;
    switch (action) {
        case "client-probe":
            return { action };
        case "client-directory":
            return clientDirectoryRequest(batch, watch);
        case "new":
            return parseCloudDraft(value);
    }
    if (!isThreadId(id)) throw new Error(cloudIssue.invalidId);
    if (action === "observed-blocker") return observedBlocker(id, watch);
    if (action === "read") return parseCloudRead(id, value);
    if (action === "archive-transcript") return { action, id };
    if (action === "loaded-activity") return parseLoadedActivity(id, value);
    if (action === "submitted-activity") return { action, id, draftId: parseLoadedDraft(draftId) };
    if (action === "change") return parseCloudWrite(id, value);
    if (
        action !== "open" ||
        (projectId !== null && !isCloudProjectId(projectId)) ||
        (boardRoute !== undefined && !isThreadId(boardRoute)) ||
        (openAttempt !== undefined && !isUuid(openAttempt))
    )
        throw new Error(cloudIssue.invalidRoute);
    return {
        action,
        id,
        projectId,
        ...(boardRoute !== undefined && { boardRoute }),
        ...(openAttempt !== undefined && { openAttempt }),
    };
}

function parseLoadedDraft(value: unknown) {
    if (!isLocalCloudDraftId(value)) throw new Error(cloudIssue.invalidDraft);
    return value;
}

export const cloudRouteMarkers = ["temporary-chat", "fromChatGptFirstSend", "workTurnVisit", "mv:"];

export function clientRoute(
    module: Record<string, unknown>,
    id: ThreadId,
    projectId: string | null,
) {
    const route = object<"mv">(module)?.mv;
    if (typeof route !== "function") throw new Error(cloudIssue.routeUnavailable);
    const path = route(id, projectId ? { gizmoId: projectId } : {});
    const expected = cloudConversationPath(id, projectId);
    if (path !== expected) throw new Error(cloudIssue.routeMismatch);
    return expected;
}

function readSelected(
    command: Extract<CloudCommand, { action: "read" }>,
    data: Awaited<ReturnType<typeof readClientData>>,
    undo: ReturnType<typeof nativeUndo>,
    scope: DesktopScope,
    resolve: (markers: string[]) => Record<string, unknown>,
) {
    const recheck = command.archiveVisit;
    const row = data.read(
        command.id,
        command.expectedOrigin,
        command.observe || recheck ? undefined : command.saved,
    );
    if (!recheck) return row;
    const { Ad } = resolve(nativeCloudMarkers);
    if (typeof Ad !== "function" || Ad(scope, row.id) !== true) throw new Error(waitingForClient);
    if (undo !== nativeUndo(command, command.id, recheck) || (command.observe && !undo))
        throw new Error(waitingForClient);
    if (!undo) return row;
    if (row.origin !== undo.origin || row.storedOnly || row.archived || row.nativeReadOnly)
        throw Error(cloudIssue.undoPending);
    return { ...row, undoReceipt: undo.receipt };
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
    visible?: (signals?: ReturnType<typeof loadedBranchSignals>) => VisibleTurn | undefined,
    branches?: ReturnType<typeof loadedBranchSignals>,
    targetWindow: EventTarget | undefined = globalThis.window,
) {
    if (command.action === "archive-fact") {
        return pendingArchiveFact(command, scope, resolve, resolve(nativeCloudMarkers), () => {
            current();
            if (!online()) throw Error(waitingForClient);
        });
    }
    if (command.action === "observed-blocker") {
        current();
        if (!targetWindow) return null;
        const listener = watchClientCache(targetWindow, scope.queryClient, accountKey(command));
        if (listener?.watch !== command.watch || !listener.current()) return null;
        return listener.branches?.bound.blocker(command.id) ?? null;
    }
    if (
        !["client-directory", "archive-transcript", "read", "open", "change"].includes(
            command.action,
        )
    )
        throw new Error(cloudIssue.nativeOnly);
    const observe = (
        data: Awaited<ReturnType<typeof readClientData>>,
        observer: ReturnType<typeof watchClientCache>,
    ) => {
        if (data.directory.coverage !== "local") return observer?.branches?.bound.clear();
        if (observer && !observer.current()) throw new Error(waitingForClient);
        const signals = observer?.branches ?? branches;
        const page = visible?.(signals);
        const target = command.action === "client-directory" ? undefined : command.id;
        if (signals) data.observeBackground(signals, page?.id, target);
        data.observeVisible(page, signals);
    };
    const undo =
        command.action === "read"
            ? nativeUndo(command, command.id, command.archiveVisit)
            : undefined;
    const load = async () => {
        const observer =
            targetWindow &&
            watchClientCache(
                targetWindow,
                scope.queryClient,
                accountKey(command),
                command.action === "client-directory" ? command.watch : undefined,
                branches,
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
            undo ? undefined : observer?.memory,
        );
        observe(data, observer || undefined);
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
            return data.directory;
        case "archive-transcript":
            return data.transcript(command.id, command.expectedOrigin);
        case "read":
            return readSelected(command, data, undo, scope, resolve);
    }
    const row = data.read(command.id, command.expectedOrigin, command.saved);
    if (row.archived || row.projectId !== command.projectId) throw new Error(waitingForClient);
    const path = clientRoute(resolve(cloudRouteMarkers), command.id, command.projectId);
    current();
    await navigate(path, command.boardRoute);
    current();
    return null;
}
