import { errorText } from "../../error-text.js";
import { object, sameJsonValue } from "../../object.js";
import {
    cloudTerminalMessage,
    cloudTime,
    isCloudWait,
    isLoadedCloudActivity,
} from "../cloud-activity.js";
import { type CloudConversation, sameCloudTime } from "../cloud-directory.js";
import { isThreadId, isUuid, type ThreadId } from "./identity.js";

export interface CloudArchiveTurn {
    turnId: string;
    endedAt: number;
    messageId: string;
    state: "review" | "blocked";
}

export type CloudArchiveSelection = (CloudArchiveTurn | { snapshot: string }) & {
    version?: number;
};

export type CloudChange =
    | { kind: "rename"; title: string; previousTitle: string }
    | { kind: "archive"; archived: boolean; updatedAt: number; turn?: CloudArchiveSelection };

export const nativeProjectOnly = "请在客户端原生菜单中调整会话项目";

export function supportedCloudChange(input: unknown) {
    const kind = object<"kind">(input)?.kind;
    return kind === "rename" || kind === "archive";
}

export const cloudWriteRetryDelayMs = 15000;
export const cloudInterruptionPending = "本轮中断原因尚未确认，请重新核对";

interface CloudWriteTarget {
    action: "change";
    id: ThreadId;
    generation: string;
}

export interface SidebarArchiveWrite extends CloudWriteTarget {
    sidebarArchive: string;
    expectedOrigin: WritableCloudOrigin;
    change: { kind: "archive"; archived: true; updatedAt: number; turn: CloudArchiveSelection };
    retryPending?: never;
    boardRoute?: never;
}

export type CloudWrite =
    | SidebarArchiveWrite
    | (CloudWriteTarget & {
          boardRoute: string;
          sidebarArchive?: never;
          change: CloudChange;
          retryPending?: true;
      });

export type CloudWriteResult =
    | { status: "confirmed"; row: CloudConversation; revision?: number }
    | { status: "rejected"; message: string; row?: CloudConversation }
    | { status: "pending" };

export function readCloudArchiveTurn(value: unknown): CloudArchiveSelection | undefined {
    const { version, snapshot } = object(value) ?? {};
    if (
        version !== undefined &&
        (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0)
    )
        return;
    const selected =
        typeof snapshot === "string" && snapshot.length > 0 && snapshot.length <= 4096
            ? { snapshot }
            : readDatedTurn(value);
    return selected && version !== undefined ? { ...selected, version } : selected;
}

function readDatedTurn(value: unknown): CloudArchiveTurn | undefined {
    const turn = object<"turnId" | "endedAt" | "messageId" | "state">(value);
    if (!turn || !isUuid(turn.turnId) || typeof turn.endedAt !== "number") return;
    const { messageId, state } = turn;
    if (
        typeof messageId !== "string" ||
        !messageId.trim() ||
        (state !== "review" && state !== "blocked")
    )
        return;
    const endedAt = cloudTime(turn.endedAt);
    return endedAt === null ? undefined : { turnId: turn.turnId, endedAt, messageId, state };
}

export function confirmedCloudArchiveTurn({
    activity,
    running,
    phaseConflict,
    storedOnly,
}: CloudConversation) {
    const phase = activity?.phase;
    if (
        running ||
        storedOnly ||
        phaseConflict ||
        !phase?.terminal ||
        activity?.waiting ||
        activity?.handoff ||
        activity?.pendingReply ||
        activity?.verifiedReply
    )
        return;
    if (!isLoadedCloudActivity(activity ?? null, phase)) return;
    const messageId = cloudTerminalMessage(phase);
    if (
        !messageId ||
        phase.key !== JSON.stringify([phase.turnId, phase.state, ["message", messageId]])
    )
        return;
    return readDatedTurn({
        turnId: phase.turnId,
        endedAt: phase.at,
        messageId,
        state: phase.state,
    });
}

export function cloudArchiveSelection(
    row: CloudConversation,
    version?: number,
): CloudArchiveSelection {
    const { activity, origin, projectId, updatedAt, running, phaseConflict } = row;
    const selection = confirmedCloudArchiveTurn(row) ?? {
        snapshot: JSON.stringify([
            origin,
            projectId,
            updatedAt,
            !!running,
            phaseConflict,
            activity?.turnId,
            activity?.phase?.key,
            activity?.phase?.at,
            activity?.pendingReply,
            activity?.verifiedReply,
            activity?.waiting,
            activity?.handoff,
            activity?.unattributedInterruptionAt,
        ]),
    };
    return version === undefined ? selection : { ...selection, version };
}

export function cloudConversationRunning({ activity, running }: CloudConversation) {
    return running === true || activity?.phase?.terminal === false;
}

function parseCloudArchiveChange(change: Record<string, unknown>): CloudChange {
    const { archived, updatedAt, turn: rawTurn } = change;
    if (
        typeof archived !== "boolean" ||
        typeof updatedAt !== "number" ||
        !Number.isFinite(updatedAt) ||
        updatedAt < 0
    )
        throw new Error("Invalid App cloud archive change");
    const turn = readCloudArchiveTurn(rawTurn);
    if (rawTurn !== undefined && (!archived || !turn)) throw new Error("Invalid App archive turn");
    return { kind: "archive", archived, updatedAt, ...(turn && { turn }) };
}

function parseSidebarArchive(id: ThreadId, input: Record<string, unknown>): SidebarArchiveWrite {
    const {
        sidebarArchive,
        generation,
        boardRoute,
        expectedOrigin,
        retryPending,
        change: raw,
    } = input;
    const change = object<"kind">(raw);
    if (
        !isUuid(sidebarArchive) ||
        !isUuid(generation) ||
        boardRoute !== undefined ||
        retryPending !== undefined ||
        (expectedOrigin !== null && expectedOrigin !== "tpp") ||
        change?.kind !== "archive"
    )
        throw new Error("Invalid sidebar archive owner");
    const parsed = parseCloudArchiveChange(change);
    if (parsed.kind !== "archive" || !parsed.archived || !parsed.turn)
        throw new Error("Invalid sidebar archive turn");
    return {
        action: "change",
        id,
        sidebarArchive,
        generation,
        expectedOrigin,
        change: { kind: "archive", archived: true, updatedAt: parsed.updatedAt, turn: parsed.turn },
    };
}

export function parseCloudWrite(id: ThreadId, input: Record<string, unknown>): CloudWrite {
    const { sidebarArchive } = input;
    if (sidebarArchive !== undefined) return parseSidebarArchive(id, input);
    const { boardRoute, generation, change: rawChange, retryPending } = input;
    const change = object(rawChange);
    if (!isThreadId(boardRoute) || !isThreadId(generation) || !change)
        throw new Error("Invalid App cloud write owner");
    const owner = {
        action: "change" as const,
        id,
        boardRoute,
        generation,
        ...(retryPending === true && { retryPending: true as const }),
    };
    const { kind, title, previousTitle } = change;
    if (kind === "rename" && typeof title === "string" && typeof previousTitle === "string") {
        const trimmed = title.trim();
        if (trimmed && trimmed.length <= 200 && previousTitle.length <= 2000)
            return {
                ...owner,
                change: { kind, title: trimmed, previousTitle },
            };
    }
    if (kind === "archive") return { ...owner, change: parseCloudArchiveChange(change) };
    if (kind === "project") throw new Error(nativeProjectOnly);
    throw new Error("Invalid App cloud conversation change");
}

export type WritableCloudOrigin = "tpp" | null;

export function writableCloudOrigin(origin: string | null): origin is WritableCloudOrigin {
    return origin === null || origin === "tpp";
}

export function matchesCloudChange(change: CloudChange, row: CloudConversation): boolean {
    if (change.kind === "rename") return row.title === change.title;
    return row.archived === change.archived;
}

export function sameCloudWriteTarget(requested: CloudChange, pending?: CloudChange): boolean {
    if (requested.kind === "rename")
        return pending?.kind === "rename" && pending.title === requested.title;
    return pending?.kind === "archive" && pending.archived === requested.archived;
}

export function concurrentCloudWrite(
    requested: CloudChange,
    pending?: CloudChange,
): CloudWriteResult {
    return sameCloudWriteTarget(requested, pending)
        ? { status: "pending" }
        : { status: "rejected", message: "此会话正在处理另一项操作，请稍后重试" };
}

interface MutationPorts {
    read(): Promise<CloudConversation>;
    send(change: CloudChange, before: CloudConversation): Promise<unknown>;
    current(): void;
    pause(ms: number): Promise<void>;
    dispatched?(): boolean;
}

export function cloudMutationAccessError(
    change: Pick<CloudChange, "kind">,
    row: CloudConversation,
) {
    if (row.storedOnly && change.kind === "rename") return "等待客户端确认当前标题";
    if (row.nativeReadOnly) return "客户端已限制此会话的原生写入";
    if (!writableCloudOrigin(row.origin)) return "此云端会话的来源尚未支持写入";
    if (row.archived && change.kind !== "archive") return "请先恢复会话，再修改会话信息";
    if (
        change.kind !== "archive" &&
        !row.archived &&
        row.activity?.unattributedInterruptionAt !== undefined
    )
        return cloudInterruptionPending;
    return undefined;
}

export function validateCloudChange(
    change: CloudChange,
    row: CloudConversation,
): string | undefined {
    const accessError = cloudMutationAccessError(change, row);
    if (accessError) return accessError;
    if (change.kind === "rename" && row.title !== change.previousTitle)
        return "会话标题已更新，请核对当前标题后重新提交";
    if (change.kind === "archive" && change.archived) return archiveRejection(change, row);
    return undefined;
}

export function cloudArchiveBlock(row: CloudConversation | undefined, record?: unknown) {
    const saved = object<"cloudHandoffTurn" | "execution">(record);
    if (saved?.cloudHandoffTurn || row?.activity?.handoff || row?.phaseConflict === "handoff")
        return "后台任务尚未确认结束，暂不能归档";
    const phase = object<"state" | "terminal">(saved?.execution);
    if (isCloudWait(row?.activity) || (phase?.state === "blocked" && phase.terminal === false))
        return "会话仍在等待回复或批准，暂不能归档";
    return;
}

function archiveRejection(
    { turn, updatedAt }: Extract<CloudChange, { kind: "archive" }>,
    row: CloudConversation,
) {
    const blocked = cloudArchiveBlock(row);
    if (blocked) return blocked;
    if (turn) {
        if (!sameJsonValue(turn, cloudArchiveSelection(row, turn.version)))
            return "会话在提交前有新一轮输入或回复，请核对后再归档";
        return;
    }
    if (!sameCloudTime(row.updatedAt, updatedAt)) return "会话在提交前已经变更，请核对后再归档";
    return "归档目标版本缺失，请刷新后再归档";
}

export function rejectedByApp(error: unknown) {
    const status = object<"status">(error)?.status;
    return typeof status === "number" && [400, 401, 403, 404, 409, 422, 429].includes(status);
}

export async function confirmCloudMutation(
    change: CloudChange,
    ports: MutationPorts,
): Promise<CloudWriteResult> {
    if (!supportedCloudChange(change)) return { status: "rejected", message: nativeProjectOnly };
    const before = await ports.read();
    ports.current();
    if (matchesCloudChange(change, before)) return { status: "confirmed", row: before };
    const message = validateCloudChange(change, before);
    if (message) return { status: "rejected", row: before, message };
    try {
        await ports.send(change, before);
    } catch (error) {
        if (ports.dispatched?.() === false)
            return { status: "rejected", message: errorText(error) };
        ports.current();
        if (rejectedByApp(error))
            return { status: "rejected", message: `App 拒绝了此操作：${errorText(error)}` };
    }
    return readCloudMutation(change, ports);
}

async function readCloudMutation(
    change: CloudChange,
    ports: MutationPorts,
): Promise<CloudWriteResult> {
    for (const delay of [0, 650, 1300]) {
        if (delay > 0) await ports.pause(delay);
        ports.current();
        try {
            const row = await ports.read();
            ports.current();
            if (matchesCloudChange(change, row)) return { status: "confirmed", row };
        } catch (error) {
            ports.current();
            if (object<"status">(error)?.status === 429) break;
        }
    }
    return { status: "pending" };
}
