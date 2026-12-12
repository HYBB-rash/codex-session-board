import { errorText } from "../../error-text.js";
import { object } from "../../object.js";
import type { ArchiveTranscript } from "../archive-transcript.js";
import {
    type CloudActivity,
    type CloudTurnHint,
    cloudArchiveTranscript,
} from "../cloud-activity.js";
import {
    type CloudConversation,
    type CloudDirectoryCheckpoint,
    type CloudDirectoryReader,
    type CloudDirectoryScan,
    type CloudHistoryWindow,
    type CloudProject,
    cloudConversation,
    cloudHistoryWindow,
    isCloudProjectId,
    readCloudDirectory,
    uniqueCloudProjects,
} from "../cloud-directory.js";
import { isCloudRateLimited } from "../cloud-rate-limit.js";
import type { CloudClientProbe } from "./cloud-client-probe.js";
import { type CloudDraftRequest, parseCloudDraft, requireCloudPage } from "./cloud-composer.js";
import {
    type CloudWrite,
    type CloudWriteResult,
    confirmCloudMutation,
    parseCloudWrite,
} from "./cloud-mutation.js";
import { type CloudProjectTargets, readCloudProjectTargets } from "./cloud-project-actions.js";
import { cloudConversationPath, isCloudDraftId } from "./conversation-route.js";
import { type DesktopAccount, isThreadId, isUuid, type ThreadId } from "./identity.js";
import type { DesktopScope } from "./world.js";

export type CloudRequest =
    | { action: "directory"; checkpoint?: CloudDirectoryCheckpoint }
    | { action: "client-probe" }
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

type Resolve = (markers: string[]) => Record<string, unknown>;

function historyList(scope: DesktopScope, resolve: Resolve) {
    const list = entry<
        (
            context: DesktopScope,
            filter: object,
            signal: AbortSignal,
        ) => ReturnType<CloudDirectoryReader["history"]>
    >(resolve(['"history-list"', 'safeGet("/conversations"', "Mj:async function"]), "Mj");
    return (archived: boolean, offset: number, limit: number) =>
        list(
            scope,
            {
                hide_snorlax: false,
                is_archived: archived,
                limit,
                offset,
                order: "updated",
            },
            AbortSignal.timeout(12000),
        );
}

async function cloudProjects(
    scope: DesktopScope,
    resolve: Resolve,
    current: () => void,
): Promise<CloudProject[]> {
    const { Sr } = resolve(['"chatgpt-projects"', '"/gizmos/snorlax/sidebar"', "Sr:()=>"]);
    if (!Sr) throw new Error("App 云端项目目录不可用");
    const query = scope.get(Sr as { value: NativeProjectList });
    const { data, error } = await query.refetch();
    current();
    if (isCloudRateLimited(error)) throw error;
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
}

function cloudReader(
    scope: DesktopScope,
    resolve: Resolve,
    current: () => void,
): CloudDirectoryReader {
    const list = historyList(scope, resolve);
    const page = entry<(options: object) => ReturnType<CloudDirectoryReader["projectPage"]>>(
        resolve(['"chatgpt-project-conversations"', '"/gizmos/{gizmo_id}/conversations"', "Pb:"]),
        "Pb",
    );
    return {
        history(archived, offset) {
            return list(archived, offset, 100);
        },
        projects: () => cloudProjects(scope, resolve, current),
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

function readCloudDetail(
    { id, accountId, userId }: DesktopAccount & { id: ThreadId },
    resolve: Resolve,
    current: () => void,
) {
    const exact = entry<(id: string, options: object) => Promise<unknown>>(
        resolve([
            'safeGet("/conversation/{conversation_id}"',
            "include_model_switcher_metadata:!1",
            "C:function",
        ]),
        "C",
    );
    return async () => {
        const detail = await exact(id, {
            expectedIdentity: { accountId, userId },
            signal: AbortSignal.timeout(12000),
        });
        current();
        if (object<"conversation_id">(detail)?.conversation_id !== id)
            throw new Error("App 云端会话回执不一致");
        return detail;
    };
}

function readCloudConversation(
    owner: DesktopAccount & { id: ThreadId },
    resolve: Resolve,
    current: () => void,
) {
    const read = readCloudDetail(owner, resolve, current);
    return async () => cloudConversation(await read(), true);
}

async function readArchivedTranscript(
    owner: DesktopAccount & { id: ThreadId },
    resolve: Resolve,
    current: () => void,
) {
    const detail = await readCloudDetail(owner, resolve, current)();
    const row = cloudConversation(detail, true);
    if (!row.archived) throw new Error("App 当前未确认此会话处于归档状态，请刷新历史。");
    return { row, transcript: cloudArchiveTranscript(detail) };
}

async function cloudChange(
    command: DesktopAccount & CloudWrite,
    scope: DesktopScope,
    resolve: Resolve,
    current: () => void,
): Promise<CloudWriteResult> {
    let handedOff = false;
    try {
        return await dispatchCloudChange(command, scope, resolve, current, {
            mark() {
                handedOff = true;
            },
            dispatched: () => handedOff,
        });
    } catch (error) {
        if (handedOff) return { status: "pending" };
        return { status: "rejected", message: errorText(error) };
    }
}

async function dispatchCloudChange(
    command: DesktopAccount & CloudWrite,
    scope: DesktopScope,
    resolve: Resolve,
    current: () => void,
    handoff: { mark(): void; dispatched(): boolean },
) {
    const { id, accountId, userId, generation, boardRoute, change } = command;
    const assertRequestCurrent = () => {
        current();
        requireCloudPage(boardRoute, generation);
    };
    assertRequestCurrent();
    resolve(["assertRequestCurrent?.()", 'dispatchMessage("fetch",', "expectedIdentity"]);
    const { Request } = resolve(["Request:()=>", '"/backend-api/"', "/__codex-api"]);
    if (!Request || typeof (Request as { safePatch?: unknown }).safePatch !== "function")
        throw new Error("此 App 构建的云端写入入口不可用");
    const native = Request as Record<string, unknown>;
    const method = change.kind === "rename" ? "safePost" : "safePatch";
    const dispatch = entry<(route: string, options: object) => Promise<unknown>>(native, method);
    const sidebar = resolve(['"chatgpt-archived-conversations"', "g6:()=>", "sY:()=>"]);
    const invalidate = entry<(scope: DesktopScope) => void>(sidebar, "g6");
    const notify = entry<(scope: DesktopScope, id: ThreadId, event: "refresh" | "archive") => void>(
        sidebar,
        "sY",
    );
    const read = readCloudConversation(command, resolve, current);
    const result = await confirmCloudMutation(change, {
        read,
        async send(mutation, before) {
            if (mutation.kind === "project") {
                const targets = await readCloudProjectTargets(scope, resolve, before, current);
                const allowed =
                    mutation.projectId === null
                        ? targets.canRemove
                        : targets.projects.some(({ id }) => id === mutation.projectId);
                if (!allowed) throw new Error("App 当前不允许将此会话移到所选位置");
            }
            assertRequestCurrent();
            const rename = mutation.kind === "rename";
            return dispatch.call(
                native,
                rename
                    ? "/conversation/id/{conversation_id}/rename"
                    : "/conversation/{conversation_id}",
                {
                    expectedIdentity: { accountId, userId },
                    assertRequestCurrent() {
                        assertRequestCurrent();
                        handoff.mark();
                    },
                    signal: AbortSignal.timeout(12000),
                    retry: "never",
                    requestBody: cloudMutationBody(mutation),
                    parameters: { path: { conversation_id: id } },
                },
            );
        },
        current,
        dispatched: handoff.dispatched,
        pause: (ms) => new Promise<void>((resume) => setTimeout(resume, ms)),
    });
    if (result.status === "confirmed") {
        current();
        invalidate(scope);
        notify(scope, id, result.row.archived ? "archive" : "refresh");
    }
    return result;
}

function cloudMutationBody(change: CloudWrite["change"]) {
    if (change.kind === "rename") return { title: change.title };
    if (change.kind === "project") return { gizmo_id: change.projectId ?? "" };
    return { is_archived: change.archived };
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
) {
    if (command.action === "directory")
        return readCloudDirectory(cloudReader(scope, resolve, current), command.checkpoint);
    if (command.action === "projects")
        return uniqueCloudProjects(await cloudProjects(scope, resolve, current));
    if (command.action === "history") {
        const { archived, offset } = command;
        const page = await historyList(scope, resolve)(
            archived,
            offset,
            !archived && offset === 0 ? 40 : 100,
        );
        current();
        return cloudHistoryWindow(page, archived, offset);
    }
    if (command.action === "read") return readCloudConversation(command, resolve, current)();
    if (command.action === "archive-transcript")
        return readArchivedTranscript(command, resolve, current);
    if (command.action === "project-targets")
        return readCloudProjectTargets(
            scope,
            resolve,
            await readCloudConversation(command, resolve, current)(),
            current,
        );
    if (command.action === "change") return cloudChange(command, scope, resolve, current);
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
