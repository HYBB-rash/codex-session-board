import { cloudIssue } from "../../i18n/wire/cloud.js";
import { object } from "../../object.js";
import { type CloudConversation, cloudConversation, sameCloudTime } from "../cloud-directory.js";
import { type HistoryCommand, historyRequestMarkers } from "./cloud-history.js";
import { accountKey, type DesktopAccount, type ThreadId } from "./identity.js";
import type { DesktopScope } from "./world.js";

interface Feedback {
    optimistic: false;
    onManualArchiveSuccess(): void;
    onArchiveUndoSuccess(): void;
}

export interface ArchiveModule {
    Request?: {
        safeGet(
            path: string,
            options: {
                expectedIdentity: DesktopAccount;
                parameters: { path: { conversation_id: ThreadId } };
                signal: AbortSignal;
                assertRequestCurrent: () => void;
            },
        ): Promise<unknown>;
    };
    q?(scope: DesktopScope, id: ThreadId, options: Feedback): void;
    Vv?(scope: DesktopScope, id: ThreadId): unknown;
    Ad?(scope: DesktopScope, id: ThreadId): boolean;
    oi?: { value: boolean };
    V6?: { value: string };
    Kw?: { value: string };
    MS?: { value: boolean };
    eZ?(row: object, user: string, mapped: boolean): boolean;
}

export const cloudArchiveUndone = "codex-enhancer:cloud-archive-undone";
type ArchiveOwner = DesktopAccount & { generation: string; archiveReceipt?: string };
type ArchiveAttempt = {
    owner: string;
    generation: string;
    origin: string | null;
    receipt: string;
    status: "pending" | "finished" | "undone";
};
const attempts = Symbol.for("codex-enhancer:cloud-archive-attempts");
function currentAttempts() {
    if (typeof window === "undefined") return;
    const existing = Object.getOwnPropertyDescriptor(window, attempts)?.value as
        | Map<ThreadId, ArchiveAttempt>
        | undefined;
    if (existing) return existing;
    const entries = new Map<ThreadId, ArchiveAttempt>();
    Object.defineProperty(window, attempts, { value: entries, configurable: true });
    return entries;
}
export function trackArchive(owner: ArchiveOwner, { id, origin }: CloudConversation) {
    const entries = currentAttempts();
    if (!entries || !owner.archiveReceipt) return;
    const attempt: ArchiveAttempt = {
        owner: accountKey(owner),
        generation: owner.generation,
        origin,
        receipt: owner.archiveReceipt,
        status: "pending",
    };
    entries.delete(id);
    const oldest = entries.keys().next();
    if (entries.size >= 64 && !oldest.done) entries.delete(oldest.value);
    entries.set(id, attempt);
    return attempt;
}

export function finishedArchives(
    command: HistoryCommand,
    owner: DesktopAccount,
    scope: DesktopScope,
    resolve: () => ArchiveModule,
) {
    if (command.action !== "sync-page" || command.page.kind !== "history") return [];
    const entries = currentAttempts();
    if (!entries?.size) return [];
    const key = accountKey(owner);
    try {
        const { Ad } = resolve();
        if (!Ad) return [];
        return [...entries].flatMap(([id, attempt]) =>
            attempt.owner === key && attempt.status !== "pending" && Ad(scope, id) === true
                ? [attempt.receipt]
                : [],
        );
    } catch {
        return [];
    }
}

export function nativeUndo(owner: DesktopAccount, id: ThreadId, generation?: string) {
    if (!generation) return;
    const attempt = currentAttempts()?.get(id);
    if (
        attempt?.status === "undone" &&
        attempt.generation === generation &&
        attempt.owner === accountKey(owner)
    )
        return attempt;
    return undefined;
}

export const activeConversationMarkers = ["Vv:", "renameActiveChatGptConversation:"];
export const archiveOwnerMarkers = ["is_temporary_chat", "owner?.user_id", "eZ:"];
export const archiveIdentityMarkers = [
    "chatGptAuthenticatedAccountId$:()=>",
    "chatGptAuthenticatedUserId$:()=>",
];
export const feedbackMarkers = [
    '"archiveChatgptConversationWithFeedback.undoArchive.unarchiveError"',
    "onManualArchiveSuccess",
    "onArchiveUndoSuccess",
];
const unavailable = cloudIssue.archiveUnavailable;

export async function readArchiveFact(
    resolve: (markers: string[]) => ArchiveModule,
    { accountId, userId }: DesktopAccount,
    before: Pick<CloudConversation, "id" | "origin">,
    current: () => void,
) {
    const { Request } = resolve(historyRequestMarkers);
    if (!Request?.safeGet) throw new Error(unavailable);
    current();
    const value = await Request.safeGet("/conversation/{conversation_id}", {
        parameters: { path: { conversation_id: before.id } },
        expectedIdentity: { accountId, userId },
        assertRequestCurrent: current,
        signal: AbortSignal.timeout(4500),
    });
    current();
    const raw = object<
        | "conversation_id"
        | "conversation_origin"
        | "workspace_id"
        | "is_accessible"
        | "is_deleted"
        | "is_temporary_chat"
    >(value);
    if (
        !raw ||
        raw.conversation_id !== before.id ||
        raw.conversation_origin !== before.origin ||
        (raw.workspace_id != null && raw.workspace_id !== accountId) ||
        raw.is_deleted ||
        raw.is_accessible === false ||
        raw.is_temporary_chat
    )
        throw new Error(cloudIssue.archiveIdentity);
    const row = cloudConversation({ ...raw, id: before.id });
    return { row, raw };
}

export type ArchiveFactCommand = {
    action: "archive-fact";
    id: ThreadId;
    origin: "tpp";
    receipt: string;
};

export async function pendingArchiveFact(
    command: DesktopAccount & ArchiveFactCommand,
    scope: DesktopScope,
    resolve: (markers: string[]) => ArchiveModule,
    actions: ArchiveModule,
    current: () => void,
) {
    const { id, receipt } = command;
    const attempt = currentAttempts()?.get(id);
    const status = attempt?.status;
    const finished =
        attempt?.receipt === receipt &&
        attempt.owner === accountKey(command) &&
        attempt.origin === command.origin &&
        status !== "pending";
    function idle() {
        current();
        if (
            actions.Ad?.(scope, id) !== true ||
            currentAttempts()?.get(id) !== attempt ||
            attempt?.status !== status
        )
            throw Error(unavailable);
    }
    const { row } = await readArchiveFact(resolve, command, command, idle);
    return { row, receipt, finished };
}

type ArchiveFact = Awaited<ReturnType<typeof readArchiveFact>>;
function checkedSummary(row: CloudConversation, fact?: ArchiveFact) {
    if (!row.storedOnly) return;
    if (
        !fact ||
        fact.row.nativeReadOnly ||
        fact.row.projectId !== row.projectId ||
        !sameCloudTime(row.updatedAt, fact.row.updatedAt)
    )
        throw new Error(cloudIssue.archiveAccess);
}

export function clientArchive(
    scope: DesktopScope,
    resolve: (markers: string[]) => ArchiveModule,
    { Ad, V6, oi }: ArchiveModule,
    owner: ArchiveOwner,
    row: CloudConversation,
    fact?: ArchiveFact,
) {
    const { id, projectId } = row;
    const { q } = resolve(feedbackMarkers);
    const { Vv } = resolve(activeConversationMarkers);
    const { eZ } = resolve(archiveOwnerMarkers);
    const { Kw, MS } = resolve(archiveIdentityMarkers);
    if (!q || !Ad || !V6 || !Vv || !eZ || !Kw || !MS) throw new Error(unavailable);
    checkedSummary(row, fact);
    const cached = archiveCandidate(Vv(scope, id), row, owner);
    const candidate = archiveCandidate(fact?.raw, row, owner);
    for (const value of [cached ?? { id }, candidate]) {
        if (!value) continue;
        if (!eZ(value, scope.get(Kw), scope.get(MS))) throw new Error(cloudIssue.owner);
    }
    const lock = scope.get(V6, projectId?.startsWith("g-p-") ? projectId : undefined);
    if (
        lock === "locked" ||
        [cached, candidate].some(
            (value) =>
                Array.isArray(value?.context_scopes) &&
                value.context_scopes.includes("LOCKED_CHATS"),
        )
    )
        throw new Error(cloudIssue.locked);
    if (lock !== "regular" && lock !== "unknown") throw new Error(unavailable);
    if (!Ad(scope, id)) throw new Error(cloudIssue.clientBusy);
    return () =>
        new Promise<"archived" | "undone" | "pending" | "readback">((finish, reject) => {
            let stop: (() => void) | undefined;
            let idle: ReturnType<typeof setTimeout> | undefined;
            const attempt = trackArchive(owner, row);
            const timeout = setTimeout(() => settle("pending"), 10000);
            function settle(result: "archived" | "undone" | "pending" | "readback") {
                if (attempt?.status === "pending" && result !== "pending")
                    attempt.status = "finished";
                clearTimeout(timeout);
                clearTimeout(idle);
                stop?.();
                finish(result);
            }
            try {
                q(scope, id, {
                    optimistic: false,
                    onManualArchiveSuccess: () => settle("archived"),
                    onArchiveUndoSuccess: () => {
                        if (attempt) attempt.status = "undone";
                        settle("undone");
                        if (typeof window !== "undefined")
                            window.dispatchEvent(
                                new CustomEvent(cloudArchiveUndone, {
                                    detail: { id, generation: owner.generation },
                                }),
                            );
                    },
                });
                if (oi && !Ad(scope, id))
                    stop = scope.watch?.(({ get }) => {
                        if (get(oi, id)) return;
                        idle ??= setTimeout(() => settle("readback"), 0);
                    });
            } catch (error) {
                clearTimeout(timeout);
                reject(error);
            }
        });
}

function archiveCandidate(
    value: unknown,
    { id, origin, projectId }: CloudConversation,
    owner: DesktopAccount,
) {
    const cached = object<
        | "conversation_id"
        | "id"
        | "workspace_id"
        | "conversation_origin"
        | "gizmo_id"
        | "is_archived"
        | "is_deleted"
        | "is_accessible"
        | "is_read_only"
        | "context_scopes"
    >(value);
    if (
        cached &&
        ((cached.conversation_id ?? cached.id) !== id ||
            (cached.workspace_id != null && cached.workspace_id !== owner.accountId) ||
            cached.conversation_origin !== origin ||
            (cached.gizmo_id ?? null) !== projectId ||
            cached.is_archived ||
            cached.is_deleted ||
            cached.is_accessible === false ||
            cached.is_read_only)
    )
        throw new Error(cloudIssue.archiveChanged);
    return cached;
}
