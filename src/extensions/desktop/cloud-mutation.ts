import { errorText } from "../../error-text.js";
import { cloudIssue, cloudRejectedPrefix } from "../../i18n/wire/cloud.js";
import { object, sameJsonValue } from "../../object.js";
import { cloudTerminalMessage, cloudTime, isLoadedCloudActivity } from "../cloud-activity.js";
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

export const nativeProjectOnly = cloudIssue.nativeProject;

export function supportedCloudChange(input: unknown) {
    const kind = object<"kind">(input)?.kind;
    return kind === "rename" || kind === "archive";
}

export const cloudWriteRetryDelayMs = 15000;
export const cloudInterruptionPending = cloudIssue.interruption;

interface CloudWriteTarget {
    action: "change";
    archiveReceipt?: string;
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
    const { activity, origin, projectId, updatedAt, running } = row;
    const selection = confirmedCloudArchiveTurn(row) ?? {
        snapshot: JSON.stringify([
            origin,
            projectId,
            updatedAt,
            !!running,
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
        throw new Error(cloudIssue.invalidArchive);
    const turn = readCloudArchiveTurn(rawTurn);
    if (rawTurn !== undefined && (!archived || !turn)) throw new Error(cloudIssue.invalidTurn);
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
        expectedOrigin !== "tpp" ||
        change?.kind !== "archive"
    )
        throw new Error(cloudIssue.invalidSidebarOwner);
    const parsed = parseCloudArchiveChange(change);
    if (parsed.kind !== "archive" || !parsed.archived || !parsed.turn)
        throw new Error(cloudIssue.invalidSidebarTurn);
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
        throw new Error(cloudIssue.invalidOwner);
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
    throw new Error(cloudIssue.invalidChange);
}

export type WritableCloudOrigin = "tpp";

export function writableCloudOrigin(origin: string | null): origin is WritableCloudOrigin {
    return origin === "tpp";
}

export function matchesCloudChange(change: CloudChange, row: CloudConversation): boolean {
    if (change.kind === "rename") return !row.titleMissing && row.title === change.title;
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
        : { status: "rejected", message: cloudIssue.operationBusy };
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
    if (row.storedOnly && change.kind === "rename") return cloudIssue.titlePending;
    if (row.nativeReadOnly) return cloudIssue.nativeReadOnly;
    if (!writableCloudOrigin(row.origin)) return cloudIssue.originReadOnly;
    if (row.archived && change.kind !== "archive") return cloudIssue.restoreFirst;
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
        return cloudIssue.titleChanged;
    if (change.kind === "archive" && change.archived) return archiveRejection(change, row);
    return undefined;
}

function archiveRejection(
    { turn, updatedAt }: Extract<CloudChange, { kind: "archive" }>,
    row: CloudConversation,
) {
    if (turn) {
        if (!sameJsonValue(turn, cloudArchiveSelection(row, turn.version)))
            return cloudIssue.newTurn;
        return;
    }
    if (!sameCloudTime(row.updatedAt, updatedAt)) return cloudIssue.sessionChanged;
    return cloudIssue.archiveVersion;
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
            return { status: "rejected", message: cloudRejectedPrefix + errorText(error) };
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
