import { errorText } from "../error-text.js";
import { compatIssue } from "../i18n/wire/compat.js";
import { serviceArchiveIssue } from "../i18n/wire/serviceArchive.js";
import { serviceDetailWire, serviceWire } from "../i18n/wire/serviceDetail.js";
import { serviceEditIssue } from "../i18n/wire/serviceEdit.js";
import { serviceHistoryIssue } from "../i18n/wire/serviceHistory.js";
import { serviceHostIssue } from "../i18n/wire/serviceHost.js";
import type { LegacyCachedCard, LoadedBoardRecords } from "../migration/runtime.js";
import { readLegacyTaskCandidates } from "../migration/session-placement.js";
import type { LocalConversationTarget } from "../navigation/contract.js";
import { sameJsonValue } from "../object.js";
import { afterDelay, serialQueue, whileActive, withInFlight } from "../runtime/requests.js";
import { emptyRecord, finalAnswer, type Phase, runtimePhase, turnInput } from "./activity.js";
import {
    type ArchiveBatch,
    type ArchiveItem,
    type ArchiveMove,
    ArchivePreconditionError,
    ArchiveReadUnavailable,
    type ArchiveRejection,
    type ArchiveRestore,
    type ArchiveSettlement,
    type ArchiveTarget,
    archiveHistory,
    archivePrecondition,
    createArchive,
    NewInputError,
    type TaskCheckFailure,
} from "./archive.js";
import { archiveMigrationDecision, canRollbackArchiveMove } from "./archive-migration.js";
import {
    boardColumnSorts,
    nextColumnSort,
    type SortPreference,
    supportsColumnSort,
} from "./column-sort.js";
import type { ArchiveImpact, ArchiveReply } from "./desktop/archive-operation.js";
import {
    accountKey,
    cardThread,
    cursorPages,
    type DesktopConnection,
    encodeCardId,
    type HostConnection,
    type HostId,
    type HostProject,
    hostManagementError,
    interactiveSource,
    interactiveThread,
    isCurrentConnection,
    isDefiniteNativeWriteFailure,
    isRemoteControl,
    isSshHost,
    isThreadId,
    type LogicalSectionId,
    localHostId,
    hostId as nativeHostId,
    nativeRequestTimeoutMs,
    requireManagedHost,
    type SidebarContext,
    type Thread,
    type ThreadId,
    type Turn,
    threadIdentityError,
    toProjectValue,
    validThreadSummary,
} from "./desktop/connection.js";
import type { LocalMembership } from "./desktop/local-projects.js";
import { type SessionLink, sessionLinkUrl } from "./desktop/session-link.js";
import {
    type DraftInput,
    type DraftRecord,
    type DraftResult,
    stageDraft,
    unresolvedDrafts,
} from "./drafts.js";
import { sha256Hex } from "./encoding.js";
import {
    createHistoryIndex,
    type IndexGate,
    type IndexResult,
    indexCandidate,
} from "./history-index.js";
import {
    cachedInput,
    differentHead,
    type InputHint,
    needsInputConfirmation,
    type ObservedInput,
    readInput,
    saveInput,
    visibleInputVersion,
} from "./host-input.js";
import {
    type BoardLedger,
    createLedgerTransactions,
    emptyLedger,
    expiredLedgerReceipt,
    isExpiredLedgerReceipt,
    type LedgerReceipt,
    type LedgerWrite,
} from "./ledger.js";
import {
    canUseHostPhase,
    decideHostWrite,
    type EditEvidence,
    type HostLifecycleWrite,
    hostAttention,
    lifecycleState,
} from "./lifecycle.js";
import { type MigrationRequest, migrationRequest } from "./migration-requests.js";
import {
    activePlacement,
    type BoardState,
    type CardRevision,
    cachedCardAccess,
    cachedCardPresence,
    migratedState,
    oldArchiveSection,
    type Placement,
    placement,
    presentState,
    sameCardRevision,
    sectionBindings,
    visibleStates,
} from "./placement.js";
import { previewReply, reviewExcerpt } from "./preview.js";
import {
    type ProjectIdentityEvidence,
    type ProjectRouteAlias,
    projectKey,
    projectKeyHost,
    projectRouteAliases,
} from "./project-identity.js";
import { createProjectManagement, type ProjectHost } from "./project-management.js";
import {
    type ProjectJournal,
    type ProjectSubmission,
    projectActions,
} from "./project-management-types.js";
import { createProjectRegistries } from "./project-registry.js";
import type { CardRecord } from "./records.js";
import { createReplySort } from "./reply-sort.js";
import {
    type ArchiveClaim,
    createTaskStore,
    type SessionEdit as Edit,
    type HostEditOperation,
    hostEditOperation,
    isTaskConflict,
} from "./session-authority/task-store.js";
import { readSessionIntent, type SessionIntent } from "./session-intent.js";
import { type BoardSettings, defaults, withCloudWorkspace } from "./settings.js";
import {
    createSideChatObserver,
    emptySideChatActivity,
    type SideChatActivity,
} from "./side-chat.js";

interface BoardPorts {
    indexGate?: IndexGate;
    signal?: AbortSignal;
    load(account: string): Promise<LoadedBoardRecords>;
    loadLedger(account: string): Promise<BoardLedger>;
    writeLedger(account: string, update: LedgerWrite): Promise<LedgerReceipt>;
    settleLedger(account: string, settlement: ArchiveSettlement): Promise<void>;
    projectJournal?(account: string, value?: ProjectJournal): Promise<unknown>;
    settings(account: string): Promise<BoardSettings>;
    closePage(): void;
    preserveBoardOnArchive?(
        boardRoute: string,
        target: { hostId: HostId; threadId: ThreadId },
    ): (() => void) | undefined;
    authority(account: string | undefined): void;
    updateStatus(start: boolean): Promise<unknown>;
    loadTaskCache?(account: string): Promise<Card[]>;
    saveTaskCache?(account: string, cards: Card[]): Promise<void>;
    proof(stage: string, detail: Record<string, unknown>): void;
}

interface HostSnapshot {
    active: Map<ThreadId, Thread>;
    incomplete: Map<ThreadId, string>;
    scanWrites?: Set<ThreadId>;
    archived: Map<ThreadId, Thread>;
    currentActive: Set<ThreadId>;
    projects: Map<string, HostProject>;
    localMemberships?: Map<ThreadId, LocalMembership | undefined>;
    membershipReadFailed?: boolean;
    connection?: HostConnection;
    error?: string;
    lastRead?: number;
    scanComplete?: boolean;
    projectRead?: boolean | undefined;
    projectError?: string;
    archiveError?: string;
    archiveStatus?: "carried" | "confirmed" | "readBeforeFailure" | undefined;
    archiveMigrationError?: string;
    archiveMigrationFailures?: { label: string; reason: string }[];
    runtimeError?: string;
    runtimeVerified?: boolean;
    historyError?: string;
    tasks?: {
        store: Awaited<ReturnType<ReturnType<typeof createTaskStore>["target"]>>;
        confirmedAt: number;
        claims: Map<string, ArchiveClaim>;
        unverified: Map<ThreadId, TaskReadIssue>;
    };
    checkingRoute?: boolean;
    priorPlacement?: { ledger: string; states: Map<ThreadId, BoardState> };
    taskError?: string;
    taskPeers?: HostConnection[];
}

interface PendingHostObservation {
    expected: number;
    record: CardRecord;
    lifecycle: Extract<HostLifecycleWrite, { kind: "observe" }>;
}

type TaskVersionChecks = Map<ThreadId, () => Promise<void>>;
type TaskReadIssue = { version: number; retryAt: number; reading?: true };

function observationHint(thread: Thread) {
    return JSON.stringify([
        thread.updatedAt,
        thread.recencyAt,
        thread.name,
        thread.cwd,
        thread.createdAt,
        thread.preview,
        thread.historyMode,
        thread.projectId,
        thread.parentThreadId,
        thread.attachedToThreadId,
        thread.status,
        thread.sessionId,
        thread.path,
        thread.forkedFromId,
        thread.source,
    ]);
}

type CachedCard = Card & { inputHint?: InputHint };

interface HistoryRead extends ObservedInput {
    stable?: { hint: string; checkedAt: number; head: string; version: number };
    checkedAt?: number;
    sequence: number;
    epoch: HostConnection["epoch"];
    error?: string;
    previewTurnId?: string;
    review?: { hint: string; text: string };
    gap?: { hint: string; reason: string };
    indexResult?: IndexResult;
    identityConflict?: boolean;
    phaseUncertain?: boolean;
    phase?: Phase;
    lastTerminal?: Phase;
    knownTurn?: true;
    retry?: { hint: string; version: number; after: number };
}

const indexReasons: Record<IndexResult, string> = {
    ready: serviceHistoryIssue.ready,
    threadUnsupported: serviceHistoryIssue.threadUnsupported,
    disabled: serviceHistoryIssue.disabled,
    unsupported: serviceHistoryIssue.unsupported,
    rejected: serviceHistoryIssue.rejected,
    pending: serviceHistoryIssue.pending,
    failed: serviceHistoryIssue.failed,
    timeout: serviceHistoryIssue.timeout,
    invalid: serviceHistoryIssue.invalid,
};

function historyHead(turn?: Turn) {
    return JSON.stringify([
        turn?.id,
        turn?.status,
        turn?.startedAt,
        turn?.completedAt,
        turn?.itemsView,
        turnInput(turn),
    ]);
}

function sameTurn(a?: Turn, b?: Turn) {
    return a?.id === b?.id && a?.status === b?.status && turnInput(a) === turnInput(b);
}

function historyReason(read?: HistoryRead) {
    if (read?.gap) return serviceDetailWire.wait(read.gap.reason);
    if (read?.indexResult) return indexReasons[read.indexResult];
    if (read?.identityConflict) return serviceHistoryIssue.identity;
    return serviceHistoryIssue.phase;
}

function historicalGap(
    listed: Thread,
    actual: Thread,
    latest: Turn | undefined,
    missingEnd: boolean,
) {
    if (
        !persistentExec(actual) ||
        actual.status.type !== "notLoaded" ||
        actual.status.activeFlags?.length ||
        observationHint(actual) !== observationHint(listed)
    )
        return;
    if (!latest) {
        if (!actual.preview?.trim()) return serviceHistoryIssue.noTurn;
        if (actual.historyMode !== "paginated") return serviceHistoryIssue.format;
        return;
    }
    if (latest.itemsView !== "summary" && latest.itemsView !== "full") return;
    if (missingEnd && latest.status === "interrupted") return serviceHistoryIssue.noEnd;
    if (
        !latest.items.some((item) => item.type === "userMessage") &&
        ["completed", "failed", "interrupted"].includes(latest.status)
    )
        return serviceHistoryIssue.noInput;
    return;
}

function projectSubmission(body: object | undefined): ProjectSubmission {
    const input = body as Partial<ProjectSubmission> | undefined;
    if (
        typeof input?.operationId !== "string" ||
        !projectActions.some((action) => action === input.action)
    )
        throw new Error(serviceHostIssue.projectInput);
    return input as ProjectSubmission;
}

type CardDraft = Omit<CardRecord, "version">;

export interface Card extends CardRevision, ReturnType<typeof cardObservation> {
    id: string;
    accountScope: string;
    accessId?: string;
    hostId: HostId;
    threadId: Thread["id"];
    title: string;
    titleFromPreview?: true;
    titleMissing?: true;
    codexStatus?: string | undefined;
    cwd: string;
    projectId: string | null;
    projectIssue?: string | null;
    projectAssignmentRevision?: string | undefined;
    createdAt?: number | null;
    recentReplyAt?: number | null;
    updatedAt: number;
    state: BoardState | null;
    sideChatActivity: SideChatActivity;
    note: string;
    deferReason?: string | null;
    canDefer?: boolean;
    automaticState?: Phase["state"];
    hasUnreadTurn?: boolean;
    hasSideChatError?: boolean;
    lifecycleManaged?: true;
    manual: boolean;
    remote: boolean;
    ordinary: boolean;
    canOpen: boolean;
    sessionLink?: SessionLink;
    readOnly: boolean;
    presence: "present" | "cachedUnknown";
    catalogCurrent: boolean;
    archived: boolean;
    source: "codex";
    followUp: boolean;
    canArchive: boolean;
    archiveReason?: string;
    archiveChecking?: boolean;
    archiveMessage?: string;
    archiveTurnId?: string | null;
    archiveInputKey?: string | null;
    archiveRestorePending?: boolean;
    canRestore?: boolean;
    legacyArchivePlacement?: boolean;
    hostLabel: string;
    archivePending: boolean;
    taskStateConfirmedAt?: number;
}

function threadProjectFields(host: HostId, id: unknown): Pick<Card, "projectId" | "projectIssue"> {
    if (typeof id === "string" && id.length > 0) return { projectId: projectKey(host, id) };
    if (id === null) return { projectId: null };
    return { projectId: null, projectIssue: serviceHostIssue.projectPending };
}

const offlineCardAccess = {
    ...cachedCardAccess,
    sectionVersion: null,
    archiveReason: serviceHostIssue.offline,
    ...cachedCardPresence,
};
export type ScanningSession = Pick<
    Card,
    "id" | "title" | "titleMissing" | "hostLabel" | "hostId" | "threadId" | "projectId"
>;
export type RecoveringSession = Pick<Card, "id" | "title" | "titleMissing" | "hostLabel"> & {
    archiveTarget?: Card;
    hostId?: Card["hostId"];
    threadId?: ThreadId;
    cloudSource?: "work" | "unknown";
    cloudProject?: string;
    cloudProjectMissing?: true;
    projectId?: string | null;
    lastState: Card["state"];
    retryAt?: number;
    confirmedAt?: number;
    reason: string;
};

const historyPollBudgetMs = 3000;
const tailReviewMs = 30000;
const catalogIntervalMs = 12000;
const activeReviewMs = 4000;
const taskReadBackoffMs = 30000;
const unsupportedOperation = serviceHostIssue.unsupported;
const accountVisit = Symbol("account visit");
type BoardAccountContext = SidebarContext & { [accountVisit]: string };

function bindAccountVisit(context: SidebarContext, visit: string): BoardAccountContext {
    return Object.defineProperty({ ...context }, accountVisit, {
        value: visit,
    }) as BoardAccountContext;
}

const newHostSnapshot = (previous?: HostSnapshot): HostSnapshot => ({
    active: new Map(),
    incomplete: new Map(),
    archived: previous?.archived ?? new Map(),
    currentActive: new Set(),
    projects: previous?.projects ?? new Map(),
    ...(previous?.tasks && { tasks: previous.tasks }),
});
function sectionScopeSuffix(id: string, { epoch }: HostConnection, visit: string): string {
    return `,${JSON.stringify(id)},${JSON.stringify(epoch)},${JSON.stringify(visit)}]`;
}

function scopedSectionVersion(
    position: Placement,
    id: string,
    visit: string,
    connection: HostConnection | undefined,
    live: boolean,
): string | null {
    return live && connection
        ? position.version.slice(0, -1) + sectionScopeSuffix(id, connection, visit)
        : null;
}

function terminalGuard(
    read?: HistoryRead,
    next?: Phase | "unverified" | null,
    epoch = read?.epoch,
) {
    const last =
        typeof next === "object" && next
            ? next.terminal
                ? next
                : undefined
            : read?.epoch === epoch
              ? read?.lastTerminal
              : undefined;
    return last ? { lastTerminal: last } : {};
}

function validHeadTransition(
    current: CardRecord,
    prior: Phase | undefined,
    evidence: EditEvidence,
    orderedTurns: string[],
) {
    if (typeof evidence !== "object") return true;
    if (!canUseHostPhase(evidence, current, orderedTurns, true)) return false;
    if (prior?.turnId !== evidence.turnId || !prior.terminal) return true;
    return canUseHostPhase(evidence, { ...current, execution: prior }, orderedTurns, true);
}

function verifiedPhase(
    ordered: boolean,
    first: EditEvidence,
    last: EditEvidence,
    evidence: EditEvidence,
) {
    return ordered && sameJsonValue(first, last) ? evidence : ("unverified" as const);
}

function hostEditEvidence(
    status: Thread["status"],
    turn: Turn | undefined,
    boundary?: Parameters<typeof runtimePhase>[2],
): EditEvidence {
    const phase = runtimePhase(status, turn, boundary);
    if (phase) return phase;
    if (status.type === "active" || status.type === "systemError") return "busy";
    return "unverified";
}

function pendingHostRead(observed: HistoryRead) {
    return observed.error !== undefined || observed.phaseUncertain === true;
}

function hasTurnHistory(record: CardRecord, observed?: HistoryRead) {
    return Boolean(
        record.inputVersion ||
            record.inputKey ||
            record.confirmedInputKey ||
            record.execution ||
            record.phaseKey ||
            record.pendingPhaseKey ||
            record.manualTurnId ||
            record.previewTurnId ||
            observed?.knownTurn,
    );
}

function identityConflict(error: unknown) {
    return error instanceof Error && error.name === "ThreadIdentityError";
}

function validExecInput(turn?: Turn) {
    if (!turn || typeof turn.id !== "string" || !turn.id.trim() || !turnInput(turn)) return false;
    const ids = turn.items.filter((item) => item.type === "userMessage").map((item) => item.id);
    return (
        ids.every((id) => typeof id === "string" && id.trim()) && new Set(ids).size === ids.length
    );
}

function persistentExec(thread: Thread) {
    return (
        thread.source === "exec" &&
        interactiveThread(thread) &&
        typeof thread.path === "string" &&
        typeof thread.sessionId === "string" &&
        Boolean(thread.path.trim() && thread.sessionId.trim())
    );
}

function canUseReviewSummary(record: CardRecord, read: Turn, prior: Phase | undefined) {
    if (record.decision || record.legacyPlacement === "deferred") return false;
    return prior?.turnId !== read.id || prior.termination === "completed";
}

function initialTurnCheck(
    thread: Thread,
    page: { data: Turn[]; nextCursor: string | null },
    historical: boolean,
    known: boolean,
    current: CardRecord,
    prior: Phase | undefined,
) {
    const { status, source } = thread;
    const read = page.data[0];
    if (!read && (known || page.nextCursor || thread.turns?.length))
        throw new Error(serviceHistoryIssue.latest);
    if (source === "exec" || current.execution) return "verify";
    if (!read)
        return status.type === "idle" || status.type === "notLoaded" ? "history" : "uncertain";
    if (
        historical &&
        canUseReviewSummary(current, read, prior) &&
        runtimePhase(status, read)?.state === "review"
    )
        return "history";
    return "verify";
}

function observedPhase(status: string, observed?: HistoryRead) {
    if (!observed || pendingHostRead(observed)) return;
    const phase = observed.phase;
    if (!phase || phase.turnId !== observed.turnId) return;
    if (status === "active") return phase.terminal ? undefined : phase;
    if (status === "systemError") return phase.state === "blocked" ? phase : undefined;
    return phase.terminal && (status === "idle" || status === "notLoaded") ? phase : undefined;
}

function stableHead(
    thread: Thread | undefined,
    turn: Turn | undefined,
    phase?: Phase | "unverified",
) {
    if (
        !thread ||
        (turn && !turnInput(turn)) ||
        phase === "unverified" ||
        phase?.terminal === false
    )
        return;
    return { checkedAt: Date.now(), hint: observationHint(thread), head: historyHead(turn) };
}

function savedDeferReason(record: CardRecord, position: Placement): string | null {
    return record.deferred?.sectionVersion === position.version ? record.deferred.reason : null;
}

function unconfirmed(failure: unknown, message: string): string {
    return failure ? errorText(failure) : message;
}

function confirmedDraftId(host: HostId, result: unknown): string | undefined {
    if (result === "registration" || result === "composer") return;
    if (host === localHostId && result && typeof result === "object") {
        const { draftId } = result as { draftId?: unknown };
        if (typeof draftId === "string" && draftId) return draftId;
    }
    throw new Error(serviceHostIssue.composer);
}

function validateProjectAssignment(card: Card, hostId: HostId, project: HostProject): void {
    if (hostId !== card.hostId || card.readOnly || !projectMatchesDirectory(project, card.cwd)) {
        throw new Error(serviceHostIssue.projectMismatch);
    }
}

function projectMatchesDirectory({ roots }: HostProject, cwd: string) {
    return roots.length === 1 && roots[0]?.path === cwd;
}

function projectAssignmentRevision(
    { epoch }: HostConnection,
    { id, version, inputVersion, cwd }: Card,
    visit: string,
    membership: LocalMembership | undefined,
) {
    return JSON.stringify([visit, epoch, id, version, inputVersion, cwd, membership?.kind]);
}

function withProjectAssignment(card: Card, visit: string, host?: HostSnapshot): Card {
    if (
        !host?.connection ||
        !host.projectRead ||
        card.readOnly ||
        card.projectId !== null ||
        card.projectIssue ||
        card.archivePending ||
        !card.canOpen ||
        ![...host.projects.values()].some((project) => projectMatchesDirectory(project, card.cwd))
    )
        return card;
    return {
        ...card,
        projectAssignmentRevision: projectAssignmentRevision(
            host.connection,
            card,
            visit,
            host.localMemberships?.get(card.threadId),
        ),
    };
}

function failedHostScan(
    desktop: DesktopConnection,
    available: HostSnapshot,
    error: unknown,
): HostSnapshot {
    return {
        ...newHostSnapshot(available),
        active: available.active,
        ...(isCurrentConnection(desktop, available.connection) && {
            connection: available.connection,
        }),
        ...(available.lastRead === undefined ? {} : { lastRead: available.lastRead }),
        scanComplete: false,
        error: errorText(error),
    };
}

function mergeActive(previous: HostSnapshot, next: HostSnapshot, writes: Set<ThreadId>): void {
    for (const [id, thread] of previous.active) {
        const confirmed = writes.has(id);
        if (confirmed) next.currentActive.add(id);
        if (confirmed || !next.active.has(id)) next.active.set(id, thread);
    }
}

function currentArchives(host: HostSnapshot) {
    const { archiveStatus } = host;
    return archiveStatus === "confirmed" || archiveStatus === "carried" ? host.archived : undefined;
}

function archiveIds(host: HostSnapshot) {
    return currentArchives(host)?.keys() ?? [];
}

function sideChatRoots(host: HostSnapshot | undefined): Set<ThreadId> {
    const roots = new Set<ThreadId>();
    if (!host) return roots;
    for (const id of [...host.currentActive, ...archiveIds(host)]) {
        const thread = host.active.get(id) ?? host.archived.get(id);
        if (thread && !thread.attachedToThreadId && !thread.parentThreadId) roots.add(id);
    }
    return roots;
}

function archiveWasRead({ archiveStatus }: HostSnapshot) {
    return archiveStatus === "confirmed" || archiveStatus === "readBeforeFailure";
}

function supportsTaskWrites(host: HostId) {
    return host === localHostId || isSshHost(host);
}

function canWrite(settings: BoardSettings, threadId: ThreadId): boolean {
    return settings.writableThreadIds?.includes(threadId) ?? true;
}

function deferralBlock(
    status: Thread["status"],
    latest?: Turn,
    termination?: Phase["termination"],
): keyof typeof serviceHistoryIssue | undefined {
    if (latest?.status === "inProgress") return "runningTurn";
    if (status.activeFlags?.includes("waitingOnApproval")) return "approval";
    if (status.activeFlags?.includes("waitingOnUserInput")) return "input";
    if (status.type === "active") return "running";
    if (status.type === "systemError") return termination === "failed" ? undefined : "unconfirmed";
    if (status.type === "idle" || status.type === "notLoaded")
        return termination && termination !== "interrupted" ? undefined : "unconfirmed";
    return "unknown";
}

function executionAccess(
    status: Thread["status"],
    observed: HistoryRead | undefined,
    live: boolean,
    writable: boolean,
) {
    const phase = live ? observedPhase(status.type, observed) : undefined;
    const termination = phase?.termination;
    const archiveReason = !live
        ? offlineCardAccess.archiveReason
        : !writable
          ? serviceHistoryIssue.readOnly
          : undefined;
    return {
        ...(phase && {
            automaticState: phase.state,
            codexStatus: executionStatus(status, termination),
        }),
        canDefer: live && writable && deferralBlock(status, undefined, termination) === undefined,
        canArchive: live && writable,
        ...(archiveReason && { archiveReason }),
    };
}

function executionStatus(status: Thread["status"], termination?: Phase["termination"]) {
    if (status.type === "active") {
        const key = deferralBlock(status);
        return key && serviceHistoryIssue[key];
    }
    if (status.type === "systemError" && termination !== "failed")
        return serviceHistoryIssue.system;
    if (!termination) return;
    return {
        completed: serviceHistoryIssue.completed,
        failed: serviceHistoryIssue.turnFailed,
        interrupted: serviceHistoryIssue.interrupted,
        "user-stop": serviceHistoryIssue.stopped,
    }[termination];
}

function cardObservation(observed: HistoryRead | undefined) {
    return {
        ...(observed?.previewTurnId && { previewTurnId: observed.previewTurnId }),
        ...(observed?.phase && { reason: observed.phase.reason }),
    };
}

function draftHost(desktop: DesktopConnection, requested?: string, selected?: HostId): HostId {
    const host = selected ?? desktop.knownHosts().find((hostId) => hostId === localHostId);
    if (!host || (requested && requested !== host)) throw new Error(serviceHostIssue.connection);
    return host;
}

function requireRequestedHost(value: string | undefined): void {
    const host = value ? nativeHostId(value) : null;
    if (host) requireManagedHost(host);
}

function unavailableCard(id: string): string {
    try {
        return hostManagementError(cardThread(id).hostId) ?? serviceHostIssue.missing;
    } catch {
        return serviceHostIssue.missing;
    }
}

export type BoardService = ReturnType<typeof createBoardService>;

export function createBoardService(desktop: DesktopConnection, ports: BoardPorts) {
    const { signal } = ports;
    let cloudSettingsRevision = 0;
    let reviewRevision = 0;
    const stoppedTurns = new Map<string, { turn: string; epoch: string; visit: string }>();
    const runtime = {
        hosts: new Map<HostId, HostSnapshot>(),
        context: undefined as BoardAccountContext | undefined,
        accountScope: null as string | null,
        records: {} as Record<string, CardRecord>,
        migrationRecords: {} as Record<string, CardRecord>,
        taskCache: new Map<string, CachedCard>(),
        savedCards: [] as CachedCard[],
        listeners: new Set<() => void>(),
        legacyCachedCards: [] as LegacyCachedCard[],
        preparing: undefined as Promise<SidebarContext> | undefined,
        refreshing: undefined as Promise<void> | undefined,
        editing: new Set<string>(),
        settings: defaults,
        observationSince: Date.now() / 1000,
        runtimeDirty: new Map<
            HostId,
            { epoch: HostConnection["epoch"]; ids: Set<ThreadId>; urgent: boolean }
        >(),
        historyReads: new Map<string, HistoryRead>(),
        pendingObservations: new Map<string, PendingHostObservation>(),
        replySort: createReplySort(desktop),
        historySequence: 0,
        ledger: emptyLedger(),
        openingDrafts: new Map<string, { projectId: string; result: Promise<DraftResult> }>(),
        restoring: new Set<string>(),
        projectAliases: [] as ProjectRouteAlias[],
    };
    const projectRegistries = createProjectRegistries(
        desktop,
        freshContext,
        captureProjectRoute,
        readHostProjects,
        nativeProjectHosts,
    );
    const projectManagement = createProjectManagement({
        enabled: projectManagementEnabled,
        scope: async () => accountKey(await freshContext()),
        hosts: projectHosts,
        load: readProjectJournal,
        store: writeProjectJournal,
        ...projectRegistries,
        usage: projectUsage,
        changed: publishSnapshot,
    });
    const indexHistory = createHistoryIndex(desktop.request, ports.indexGate);
    const taskStore = createTaskStore(desktop);
    const taskCacheFailed = reportFailure("board-task-cache-failed");
    const sideChats = createSideChatObserver(
        desktop,
        (host) =>
            runtime.context && {
                identity: runtime.context,
                roots: sideChatRoots(runtime.hosts.get(host)),
                maxPages: runtime.settings.maxPages,
            },
        publishSnapshot,
        (detail) => ports.proof("board-side-chat-coverage", detail),
    );
    signal?.addEventListener(
        "abort",
        () => {
            runtime.listeners.clear();
            sideChats.clear();
        },
        { once: true },
    );

    function reportFailure(stage: string) {
        return (error: unknown) => {
            ports.proof(stage, { error: errorText(error) });
        };
    }

    function taskPlacement(hostId: HostId, thread: Thread): Placement {
        const id = encodeCardId(hostId, thread.id);
        const host = runtime.hosts.get(hostId);
        return {
            sectionId: null,
            version: JSON.stringify([
                host?.tasks?.store.id ?? null,
                runtime.records[id]?.version ?? 0,
                currentHistoryRead(hostId, id)?.turnId ?? null,
            ]),
            managed: true,
        };
    }

    function hostLifecycleState(
        hostId: HostId,
        thread: Thread | undefined,
        record: CardRecord,
        id: string,
        archived = false,
    ) {
        if (!thread) return null;
        if (archived || runtime.settings.taskState !== "host") return lifecycleState(record);
        const peer =
            id === thread.id && thread.status.type !== "active"
                ? sharedTaskExecution(thread.id, record.execution?.turnId)
                : undefined;
        const status = (peer?.thread ?? thread).status.type;
        const observed = currentHistoryRead(peer?.hostId ?? hostId, peer?.id ?? id);
        const phase = observedPhase(status, observed);
        const pending = pendingDecision(hostId, thread.id);
        return phase ? hostAttention(pending?.record ?? record, phase) : null;
    }

    function sharedTaskExecution(threadId: ThreadId, turnId?: string) {
        const peers = [...runtime.hosts].flatMap(([route, host]) => {
            if (!isSshHost(route) || canonicalSessionHost(route, threadId) !== localHostId)
                return [];
            const thread = host?.active.get(threadId);
            return thread && !host?.taskError && confirmedThreads(host)?.has(threadId)
                ? [{ thread, hostId: route, id: encodeCardId(route, threadId) }]
                : [];
        });
        return (
            peers.find(({ thread }) => ["active", "systemError"].includes(thread.status.type)) ??
            (turnId
                ? peers.find(({ hostId, id }) => {
                      const observed = currentHistoryRead(hostId, id);
                      return (
                          observed?.turnId === turnId && !observed.phaseUncertain && !observed.error
                      );
                  })
                : undefined)
        );
    }

    function currentHistoryRead(hostId: HostId, id: string) {
        const observed = runtime.historyReads.get(id);
        return observed?.epoch === runtime.hosts.get(hostId)?.connection?.epoch
            ? observed
            : undefined;
    }

    function pendingObservation(hostId: HostId, id: string) {
        const pending = runtime.pendingObservations.get(id);
        const origin = pending?.lifecycle.phase.observedOn;
        const host = runtime.hosts.get(hostId);
        if (!pending || !origin || !host?.connection) return;
        if (
            origin.visit !== runtime.context?.[accountVisit] ||
            origin.scope !== runtime.accountScope ||
            origin.ledger !== host.tasks?.store.id ||
            origin.epoch !== host.connection.epoch ||
            origin.route !== hostId ||
            pending.expected !== (runtime.records[id]?.version ?? 0)
        )
            return;
        return pending;
    }

    function pendingDecision(hostId: HostId, threadId: ThreadId) {
        if (!runtime.pendingObservations.size) return;
        const id = encodeCardId(hostId, threadId);
        const owner = canonicalSessionHost(hostId, threadId);
        const ledger = runtime.hosts.get(hostId)?.tasks?.store.id;
        const version = runtime.records[id]?.version ?? 0;
        for (const key of runtime.pendingObservations.keys()) {
            const { hostId: route, threadId: thread } = cardThread(key);
            if (thread !== threadId || canonicalSessionHost(route, thread) !== owner) continue;
            const pending = pendingObservation(route, key);
            if (
                pending?.expected === version &&
                pending.lifecycle.phase.observedOn?.ledger === ledger
            )
                return pending;
        }
        return;
    }

    function taskRouteError(host: HostSnapshot | undefined) {
        if (!host?.connection || host.taskError) return host?.taskError;
        if (!isSshHost(host.connection.hostId)) return;
        if (
            host.taskPeers?.some(
                (peer) =>
                    !isCurrentConnection(desktop, peer) ||
                    runtime.hosts.get(peer.hostId)?.taskError,
            )
        )
            return serviceHostIssue.changed;
        return undefined;
    }

    function taskTargetError(taskCheck: TaskCheckFailure) {
        return Object.assign(new Error(serviceHostIssue.unconfirmed), { taskCheck });
    }

    function checkTaskRecord(issue: TaskReadIssue | undefined) {
        if (issue) throw taskTargetError(issue.reading ? "reading-record" : "record-unavailable");
    }

    function currentTaskTarget(connection: HostConnection, threadId: ThreadId) {
        const host = runtime.hosts.get(connection.hostId);
        const error = taskRouteError(host);
        if (error) throw new Error(error);
        if (host?.checkingRoute) throw taskTargetError("checking-route");
        if (!supportsTaskWrites(connection.hostId)) throw taskTargetError("unsupported");
        if (!host?.tasks) throw taskTargetError("missing-store");
        if (host.tasks.store.connection.epoch !== connection.epoch)
            throw taskTargetError("connection-changed");
        if (host.tasks.store.scope !== requiredScope()) throw taskTargetError("scope-changed");
        checkTaskRecord(host.tasks.unverified.get(threadId));
        return host.tasks.store;
    }

    function checkRouteBeforeWrite(connection: HostConnection, threadId: ThreadId) {
        desktop.assertCurrent(connection);
        if (isSshHost(connection.hostId)) currentTaskTarget(connection, threadId);
    }

    const enqueueLedger = serialQueue();
    const ledger = createLedgerTransactions(
        activeVisit,
        () => runtime.ledger,
        writeLedger,
        enqueueLedger,
    );
    const archive = createArchive({
        ledger,
        isArchived,
    });

    function hostLabel(host: HostId): string {
        if (host === localHostId) return serviceWire.local;
        return runtime.context?.remoteHostNames?.[host] ?? host.slice(host.lastIndexOf(":") + 1);
    }

    function projectManagementEnabled() {
        return runtime.settings.projectManagement === true && ports.projectJournal !== undefined;
    }

    function readProjectJournal(account: string): Promise<ProjectJournal> {
        if (!ports.projectJournal) throw new Error(serviceHostIssue.journal);
        return ports.projectJournal(account) as Promise<ProjectJournal>;
    }

    async function writeProjectJournal(account: string, journal: ProjectJournal) {
        if (!ports.projectJournal) throw new Error(serviceHostIssue.journal);
        requireAccount(account);
        await ports.projectJournal(account, journal);
        requireAccount(account);
    }

    function canonicalProjectHost(host: HostId): HostId {
        return runtime.projectAliases.find(({ control }) => control === host)?.ssh ?? host;
    }

    function canonicalSessionHost(host: HostId, thread?: ThreadId): HostId {
        const source = runtime.hosts.get(host);
        if (!thread || !source?.taskPeers || !isLive(source)) return host;
        for (const peer of source.taskPeers) {
            const target = runtime.hosts.get(peer.hostId);
            if (taskRouteError(target) || target?.connection?.epoch !== peer.epoch) continue;
            if (
                confirmedThreads(target)?.has(thread) ||
                confirmedThreads(target, true)?.has(thread)
            )
                return peer.hostId;
        }
        return host;
    }

    function isLive(host?: HostSnapshot): boolean {
        return isCurrentConnection(desktop, host?.connection);
    }

    function confirmedThreads(host: HostSnapshot | undefined, archived = false) {
        if (host && isLive(host)) return archived ? currentArchives(host) : host.currentActive;
        return undefined;
    }

    function currentProjectConnection(host?: HostSnapshot) {
        return host?.projectRead && isLive(host) ? host.connection : undefined;
    }

    function captureProjectRoute(value: string) {
        const host = nativeHostId(value);
        if (!host) throw new Error(serviceHostIssue.invalidHost);
        return desktop.capture(host);
    }

    function nativeProjectHosts() {
        return [
            ...new Set([
                localHostId,
                ...runtime.hosts.keys(),
                ...runtime.projectAliases.flatMap(({ control, ssh }) => [control, ssh]),
            ]),
        ];
    }

    function projectRoutes() {
        const routes = new Map<HostId, [HostId, HostSnapshot]>();
        for (const [route, host] of runtime.hosts) {
            const canonical = canonicalProjectHost(route);
            const previous = routes.get(canonical);
            if (!previous || projectRouteRank(route, host) > projectRouteRank(...previous))
                routes.set(canonical, [route, host]);
        }
        return routes;
    }

    function projectRouteRank(route: HostId, data: HostSnapshot) {
        return (currentProjectConnection(data) ? 2 : 0) + (isRemoteControl(route) ? 0 : 1);
    }

    function projectHosts(): ProjectHost[] {
        return [...projectRoutes()].map(([canonical, [id, host]]) => ({
            id,
            label: hostLabel(canonical),
            local: canonical === localHostId,
            connected: isLive(host),
            complete: host.projectRead === true,
            writable: !isRemoteControl(id),
            acceptsNativeHost: (candidate) => {
                const route = nativeHostId(candidate);
                return route !== null && canonicalProjectHost(route) === canonical;
            },
            nativeHostAvailable: (candidate) => {
                const route = nativeHostId(candidate);
                return route !== null && isLive(runtime.hosts.get(route));
            },
            key: (projectId) => projectKey(canonical, projectId),
            projects: [...host.projects.values()].map(toProjectValue),
        }));
    }

    async function projectUsage(hostId: string, projectId: string) {
        const connection = captureProjectRoute(hostId);
        const context = await freshContext();
        async function count(archived: boolean) {
            try {
                const threads = await listedThreads(connection, archived);
                return [...threads.values()].filter((thread) => thread.projectId === projectId)
                    .length;
            } catch {
                return null;
            }
        }
        const [active, archived] = await Promise.all([count(false), count(true)]);
        await verifyConnection(connection, context);
        return { active, archived };
    }

    function unsupportedRemoteHosts() {
        return desktop.unsupportedHosts().map((host) => ({
            ...host,
            hostLabel: hostLabel(host.hostId),
        }));
    }

    let lastCatalog = 0;
    let catalogGeneration = 0;
    let targeted: Promise<void> | undefined;
    const enqueueObservation = serialQueue();

    async function refresh(): Promise<void> {
        if (targeted) await targeted.catch(() => undefined);
        signal?.throwIfAborted();
        if (!runtime.refreshing) {
            const generation = catalogGeneration;
            const preparing = prepareBoardAccount();
            runtime.preparing = preparing;
            runtime.refreshing = preparing
                .then(readBoardHosts)
                .then(() => {
                    if (catalogGeneration === generation) lastCatalog = Date.now();
                    publishSnapshot();
                })
                .catch((error: unknown) => {
                    sideChats.clear();
                    ports.authority(undefined);
                    publishSnapshot();
                    throw error;
                })
                .finally(() => {
                    runtime.preparing = undefined;
                    runtime.refreshing = undefined;
                });
        }
        await runtime.refreshing;
    }

    function publishSnapshot() {
        for (const listener of runtime.listeners) listener();
    }

    function recentArchiveScope() {
        return runtime.settings.recentResults && runtime.context
            ? (runtime.accountScope ?? undefined)
            : undefined;
    }

    function withdrawAccount(previous: BoardAccountContext | undefined) {
        if (!previous || previous[accountVisit] !== runtime.context?.[accountVisit]) return;
        runtime.context = undefined;
        runtime.accountScope = null;
        runtime.runtimeDirty.clear();
        stoppedTurns.clear();
        sideChats.clear();
        ports.authority(undefined);
        publishSnapshot();
    }

    async function readAccount(previous = runtime.context) {
        try {
            return await desktop.context();
        } catch (error) {
            withdrawAccount(previous);
            throw error;
        }
    }

    async function prepareBoardAccount(): Promise<BoardAccountContext> {
        const context = await readAccount();
        const account = accountKey(context);
        const previous = runtime.context;
        const visit =
            previous && account === accountKey(previous) ? previous[accountVisit] : undefined;
        const switched = visit === undefined;
        if (switched) withdrawAccount(previous);
        const startingRevision = cloudSettingsRevision;
        const settings = await ports.settings(account);
        if (switched || settings.taskState !== runtime.settings.taskState)
            await loadAccount(account);
        forgetReadOnlyReviews(settings);
        runtime.settings = {
            ...settings,

            ...(!switched &&
                startingRevision !== cloudSettingsRevision && {
                    cloudSessionScopes: runtime.settings.cloudSessionScopes ?? [],
                }),
        };
        runtime.context = bindAccountVisit(context, visit ?? crypto.randomUUID());
        ports.authority(account);
        if (switched) publishSnapshot();
        return runtime.context;
    }

    async function readBoardHosts(context: SidebarContext): Promise<void> {
        const account = accountKey(context);
        const hosts = await desktop.discoverHosts();
        await Promise.all(hosts.map((host) => refreshHost(host, context)));
        requireAccountVisit(context);
        await Promise.all(hosts.filter(isSshHost).map((host) => finishSshTasks(host, context)));
        if (projectManagementEnabled()) await refreshProjectDiscovery(context, account);
        else runtime.projectAliases = [];
        requireAccountVisit(context);
        if (runtime.settings.taskState === "host") await refreshTaskRoutes(context);
        requireAccount(account);
        await rememberTasks(context);
    }

    async function finishSshTasks(route: HostId, context: SidebarContext) {
        const host = runtime.hosts.get(route);
        const connection = host?.connection;
        if (!host || !connection || !isLive(host) || (!host.currentActive.size && host.error))
            return;
        try {
            await finishHostTasks(connection, host, context);
        } catch (error) {
            host.taskError = errorText(error);
        }
    }

    async function refreshTaskRoutes(context: SidebarContext) {
        const live = [...runtime.hosts].filter(([, host]) => isLive(host));
        const stores = live.flatMap(([, host]) => {
            const store = host.tasks?.store;
            return !taskRouteError(host) &&
                store?.connection.epoch === host.connection?.epoch &&
                store?.scope === requiredScope()
                ? [store]
                : [];
        });
        if (!stores.length) return;
        stores.sort(
            (a, b) =>
                Number(b.connection.hostId === localHostId) -
                Number(a.connection.hostId === localHostId),
        );
        await Promise.all(
            live.map(async ([route, host]) => {
                if (!isRemoteControl(route) || !host.connection) return;
                try {
                    const control = await taskStore.existingTarget(
                        host.connection,
                        requiredScope(),
                        context,
                    );
                    const matches = await Promise.all(
                        stores.map(async (store) =>
                            (await taskStore.sharesLedger(store, control))
                                ? [store.connection]
                                : [],
                        ),
                    );
                    host.taskPeers = matches.flat();
                } catch {
                    host.taskError = serviceHostIssue.remoteRead;
                }
            }),
        );
    }

    async function loadAccount(account: string): Promise<void> {
        stoppedTurns.clear();
        runtime.pendingObservations.clear();
        const [{ records, legacyCachedCards }, ledger, accountScope, taskCache] = await Promise.all(
            [
                ports.load(account),
                ports.loadLedger(account),
                sha256Hex(account),
                ports.loadTaskCache?.(account).catch(taskCacheFailed),
            ],
        );
        if (account !== accountKey(await desktop.context()))
            throw new Error(serviceHostIssue.account);
        runtime.hosts.clear();
        runtime.editing = new Set();
        runtime.projectAliases = [];
        sideChats.clear();
        runtime.runtimeDirty.clear();
        runtime.historyReads.clear();
        runtime.replySort = createReplySort(desktop);
        runtime.migrationRecords = readLegacyTaskCandidates(records);
        runtime.records = {};
        runtime.savedCards = (taskCache ?? []).filter((card) => card.accountScope === accountScope);
        runtime.taskCache = new Map(
            runtime.savedCards.map((card) => [
                card.id,
                { ...card, sideChatActivity: emptySideChatActivity },
            ]),
        );
        runtime.legacyCachedCards = legacyCachedCards;
        runtime.ledger = ledger;
        runtime.accountScope = accountScope;
    }

    function pendingInputHint(card: Card, host: HostSnapshot) {
        const ledger = host.tasks?.store.id;
        const key = currentHistoryRead(card.hostId, card.id)?.lastInput;
        return ledger && key && card.followUp
            ? { inputHint: { ledger, key, version: card.version, inputVersion: card.inputVersion } }
            : {};
    }

    function rememberHostTasks(hostId: HostId, host: HostSnapshot, context: SidebarContext) {
        if (!host.scanComplete || !isLive(host)) return;
        const confirmed = (card: Card) => {
            if (host.taskError || !host.tasks || host.tasks.unverified.has(card.threadId))
                return false;
            if (card.archived) return archiveWasRead(host);
            return !host.currentActive.has(card.threadId) || !recoveryReason(card);
        };
        runtime.taskCache.forEach((card, id) => {
            if (
                card.hostId === hostId &&
                (confirmed(card) || (card.archived && host.currentActive.has(card.threadId)))
            )
                runtime.taskCache.delete(id);
        });
        for (const {
            projectAssignmentRevision: _assignment,
            hasUnreadTurn: _unread,
            hasSideChatError: _sideError,
            accessId: _access,
            automaticState: _destination,
            taskStateConfirmedAt: _checked,
            archiveInputKey: _input,
            ...card
        } of hostCards(hostId, host, context)) {
            if (card.hostId === hostId && card.presence === "present" && confirmed(card))
                runtime.taskCache.set(card.id, {
                    ...card,
                    ...pendingInputHint(card, host),
                    ...offlineCardAccess,
                    canDefer: false,
                    canRestore: false,
                    sideChatActivity: emptySideChatActivity,
                });
        }
    }

    async function rememberTasks(context: SidebarContext) {
        const account = accountKey(context);
        for (const [hostId, host] of runtime.hosts)
            if (canonicalSessionHost(hostId) === hostId) rememberHostTasks(hostId, host, context);
        if (!ports.saveTaskCache) return;
        const cards = [...runtime.taskCache.values()];
        if (sameJsonValue(cards, runtime.savedCards)) return;
        const visit = requireAccountVisit(context);
        try {
            await ports.saveTaskCache(account, cards);
            if (runtime.context?.[accountVisit] === visit) runtime.savedCards = cards;
        } catch (error) {
            taskCacheFailed(error);
        }
    }

    function taskVersionChecks(
        store: Awaited<ReturnType<typeof taskStore.target>>,
        host: HostSnapshot,
        versions: Awaited<ReturnType<typeof taskStore.heads>>["versions"],
        account: string,
    ) {
        const unverified = new Map<ThreadId, TaskReadIssue>();
        const checks: TaskVersionChecks = new Map();
        const previous = host.tasks?.store === store ? host.tasks.unverified : undefined;
        const threads = new Set([...host.active.keys(), ...host.archived.keys()]);
        for (const threadId of threads) {
            const version = versions.get(threadId)?.sequence ?? 0;
            const id = encodeCardId(store.connection.hostId, threadId);
            if (
                (previous || version === 0) &&
                version === (runtime.records[id]?.version ?? 0) &&
                !previous?.has(threadId)
            )
                continue;
            unverified.set(threadId, { version, retryAt: 0, reading: true });
            checks.set(threadId, async () => {
                const failure = await readTaskVersion(
                    store,
                    threadId,
                    version,
                    account,
                    id,
                    previous?.get(threadId),
                );
                if (failure) unverified.set(threadId, failure);
                else unverified.delete(threadId);
            });
        }
        return { unverified, checks };
    }

    async function checkRemainingVersions(checks: TaskVersionChecks) {
        for (const [id, read] of checks) {
            checks.delete(id);
            await read();
        }
    }

    async function readTaskVersion(
        store: Awaited<ReturnType<typeof taskStore.target>>,
        threadId: ThreadId,
        version: number,
        account: string,
        id: string,
        retry?: TaskReadIssue,
    ): Promise<TaskReadIssue | undefined> {
        if (version < (runtime.records[id]?.version ?? 0)) return { version, retryAt: 0 };
        if (retry?.version === version && retry.retryAt > Date.now()) return retry;
        try {
            const record = await taskStore.read(store, threadId, version);
            desktop.assertCurrent(store.connection);
            const confirmed = runtime.records[id];
            if (confirmed?.version === version && !sameJsonValue(record, confirmed))
                throw new Error(serviceHostIssue.readback);
            rememberRecord(account, id, record, true);
            return undefined;
        } catch {
            requireAccount(account);
            desktop.assertCurrent(store.connection);
            return { version, retryAt: Date.now() + taskReadBackoffMs };
        }
    }

    async function verifySshRoute(
        host: HostSnapshot,
        store: Awaited<ReturnType<typeof taskStore.target>>,
    ) {
        const local = runtime.hosts.get(localHostId);
        const anchor = local?.tasks?.store;
        if (anchor?.id !== store.id) return;
        if (!isLive(local) || local?.taskError || !(await taskStore.sharesLedger(anchor, store)))
            throw new Error(serviceHostIssue.ssh);
        desktop.assertCurrent(anchor.connection);
        if (runtime.settings.taskState === "host") host.taskPeers = [anchor.connection];
    }

    function retireReplacedLedger(host: HostSnapshot, hostId: HostId, next: string) {
        if (!host.tasks || host.tasks.store.id === next) return;
        const keys = new Set([
            ...Object.keys(runtime.records),
            ...runtime.historyReads.keys(),
            ...runtime.pendingObservations.keys(),
        ]);
        for (const id of keys) {
            if (cardThread(id).hostId !== hostId) continue;
            delete runtime.records[id];
            runtime.historyReads.delete(id);
            runtime.pendingObservations.delete(id);
        }
    }

    async function refreshTasks(
        connection: HostConnection,
        host: HostSnapshot,
        context: SidebarContext,
    ) {
        const account = accountKey(context);
        try {
            const store = await taskStore.target(connection, requiredScope(), context);
            const { versions, claims } = await taskStore.heads(store);
            requireAccount(account);
            delete host.taskPeers;
            if (isSshHost(connection.hostId)) await verifySshRoute(host, store);
            retireReplacedLedger(host, connection.hostId, store.id);
            const { unverified, checks } = taskVersionChecks(store, host, versions, account);
            if (
                runtime.settings.taskState === "migration" ||
                runtime.ledger.archiveMigrationEnabled
            )
                await checkRemainingVersions(checks);
            requireAccountVisit(context);
            desktop.assertCurrent(connection);
            host.tasks = { store, confirmedAt: Date.now() / 1000, claims, unverified };
            delete host.taskError;
            return checks;
        } catch (error) {
            host.taskError = errorText(error);
            return undefined;
        } finally {
            delete host.checkingRoute;
        }
    }

    function threadPages(connection: HostConnection, archived: boolean, threadId?: ThreadId) {
        return cursorPages(
            (cursor) =>
                desktop.list(connection, archived, cursor, runtime.settings.pageSize, threadId),
            serviceHostIssue.cursor,
            {
                pages: () => runtime.settings.maxPages,
                exhausted: () => serviceDetailWire.pages(runtime.settings.maxPages),
            },
        );
    }

    function collectThread(
        rows: Map<ThreadId, Thread>,
        thread: Thread,
        invalid: (thread?: Thread) => void,
    ) {
        if (!thread) return invalid();
        if (!interactiveSource(thread)) return;
        if (!isThreadId(thread.id)) return invalid();
        if (!validThreadSummary(thread)) return invalid(thread);
        const previous = rows.get(thread.id);
        if (!previous || thread.updatedAt > previous.updatedAt) rows.set(thread.id, thread);
    }

    async function listedThreads(
        connection: HostConnection,
        archived: boolean,
        rows = new Map<ThreadId, Thread>(),
        invalid: (thread?: Thread) => void = () => {
            throw new Error(serviceHostIssue.directory);
        },
    ) {
        for await (const { data } of threadPages(connection, archived))
            for (const thread of data) collectThread(rows, thread, invalid);
        return rows;
    }

    async function listedThread(connection: HostConnection, archived: boolean, id: ThreadId) {
        for await (const { data } of threadPages(connection, archived, id)) {
            const thread = data.find(
                (row) => interactiveThread(row) && row.id === id && validThreadSummary(row),
            );
            if (thread) return thread;
        }
        return undefined;
    }

    function stagePlacements(
        route: HostId,
        host: HostSnapshot,
        next: HostSnapshot,
        ids: Set<ThreadId>,
    ) {
        if (
            !supportsTaskWrites(route) ||
            !isLive(host) ||
            !host.tasks ||
            runtime.settings.taskState !== "host"
        )
            return;
        const states = new Map<ThreadId, BoardState>();
        for (const threadId of ids) {
            const before = host.active.get(threadId);
            const after = next.active.get(threadId);
            if (
                !before ||
                !after ||
                !sameBranchIdentity(before, after) ||
                !host.currentActive.has(threadId) ||
                unverifiedTaskReason(host, threadId)
            )
                continue;
            const id = encodeCardId(route, threadId);
            const placement = hostLifecycleState(
                route,
                before,
                runtime.records[id] ?? emptyRecord,
                id,
            );
            if (placement) states.set(threadId, placement);
        }
        next.priorPlacement = { ledger: host.tasks.store.id, states };
    }

    function carryHostDetails(last: HostSnapshot, next: HostSnapshot) {
        if (last.taskError) next.taskError = last.taskError;
        if (last.taskPeers) next.taskPeers = last.taskPeers;
        next.archived = last.archived;
        next.archiveStatus = currentArchives(last) && "carried";
        next.projectRead = last.projectRead;
        if (last.localMemberships) next.localMemberships = last.localMemberships;
        if (last.membershipReadFailed) next.membershipReadFailed = true;
    }

    async function refreshHost(hostId: HostId, context: SidebarContext): Promise<void> {
        const last = runtime.hosts.get(hostId) ?? newHostSnapshot();
        const next = newHostSnapshot(last);
        const writes = new Set<ThreadId>();
        last.scanWrites = writes;
        try {
            const connection = desktop.capture(hostId);
            await readActive(connection, next);
            await verifyConnection(connection, context);
            next.currentActive = new Set(next.active.keys());
            if (last.connection?.epoch === connection.epoch) {
                carryHostDetails(last, next);
                stagePlacements(hostId, last, next, next.currentActive);
            }
            mergeActive(last, next, writes);
            next.connection = connection;
            const lastRead = next.scanComplete ? Date.now() / 1000 : last.lastRead;
            if (lastRead !== undefined) next.lastRead = lastRead;
            runtime.hosts.set(hostId, next);
            await refreshHostDetails(connection, next, context);
        } catch (error) {
            const available = runtime.hosts.get(hostId) ?? last;
            runtime.hosts.set(hostId, failedHostScan(desktop, available, error));
        } finally {
            delete last.scanWrites;
        }
    }

    async function refreshHostDetails(
        connection: HostConnection,
        host: HostSnapshot,
        context: SidebarContext,
    ) {
        if (!supportsTaskWrites(connection.hostId)) host.taskError = serviceHostIssue.viewOnly;
        else if (isSshHost(connection.hostId)) host.checkingRoute = true;
        await refreshArchives(connection, host);
        const projects = refreshProjects(connection, host);
        if (connection.hostId === localHostId)
            await Promise.all([
                projects,
                refreshLocalMemberships(connection, host, context),
                finishHostTasks(connection, host, context),
            ]);
        else if (isRemoteControl(connection.hostId))
            await Promise.all([projects, readHistory(connection, host, context, [])]);
        else await projects;
    }

    async function finishHostTasks(
        connection: HostConnection,
        host: HostSnapshot,
        context: SidebarContext,
    ) {
        try {
            await checkHostTasks(connection, host, context);
        } finally {
            delete host.priorPlacement;
        }
    }

    async function checkHostTasks(
        connection: HostConnection,
        host: HostSnapshot,
        context: SidebarContext,
    ) {
        const checks = await refreshTasks(connection, host, context);
        if (taskRouteError(host)) return readHistory(connection, host, context, []);
        if (runtime.ledger.archiveMigrationEnabled)
            await migrateArchiveHost(connection, host, context);
        await Promise.all([
            finishArchiveRefresh(connection, host).then(() => sideChats.refresh(connection)),
            runtime.settings.taskState !== "migration"
                ? observeHost(connection, host, context, checks)
                : readHistory(connection, host, context, []),
        ]);
    }

    async function readActive(connection: HostConnection, host: HostSnapshot): Promise<void> {
        try {
            await listedThreads(connection, false, host.active, (thread) => {
                host.error = serviceHostIssue.activeDirectory;
                if (thread)
                    host.incomplete.set(
                        thread.id,
                        typeof thread.name === "string" ? thread.name : thread.id,
                    );
            });
            host.scanComplete = !host.error;
        } catch (error) {
            if (!host.active.size && !host.incomplete.size) throw error;
            host.error = errorText(error);
        }
    }

    async function refreshArchives(connection: HostConnection, host: HostSnapshot): Promise<void> {
        try {
            const archived = await listedThreads(connection, true, new Map(), () => {
                host.archiveError = serviceHostIssue.archives;
            });
            await verifyConnection(connection);
            acceptArchiveDirectory(host, archived);
        } catch (error) {
            host.archiveStatus = archiveWasRead(host) ? "readBeforeFailure" : undefined;
            host.archiveError = errorText(error);
        }
    }

    async function finishArchiveRefresh(connection: HostConnection, host: HostSnapshot) {
        if (host.archiveStatus !== "confirmed") return;
        try {
            await verifyConnection(connection);
            await reconcileArchiveDirectory(connection, host);
            if (host.scanComplete && !host.archiveError)
                await reconcileActiveArchives(connection, host);
        } catch (error) {
            host.archiveStatus = "readBeforeFailure";
            host.archiveError = errorText(error);
        }
    }

    async function projectEvidence(context: SidebarContext): Promise<ProjectIdentityEvidence[]> {
        const routes = [...runtime.hosts].flatMap(([hostId, host]) => {
            const connection = hostId !== localHostId && currentProjectConnection(host);
            return connection ? [{ hostId, host, connection }] : [];
        });
        if (!routes.some(({ hostId }) => isRemoteControl(hostId))) return [];
        return Promise.all(
            routes.map(async ({ hostId, host, connection }) => {
                const codexHome = await desktop
                    .dataHome(connection, context)
                    .catch(() => undefined);
                return {
                    hostId,
                    projects: host.projects,
                    ...(codexHome && { codexHome }),
                    members: new Map(
                        [...archiveIds(host), ...host.currentActive].map((id) => [
                            id,
                            (host.active.get(id) ?? host.archived.get(id))?.projectId ?? null,
                        ]),
                    ),
                };
            }),
        );
    }

    async function refreshProjectDiscovery(context: SidebarContext, account: string) {
        await freshContext(context);
        const journal = await readProjectJournal(account);
        const aliases = projectRouteAliases(await projectEvidence(context), journal.aliases ?? []);
        await freshContext(context);
        runtime.projectAliases = aliases;
        if (JSON.stringify(journal.aliases ?? []) !== JSON.stringify(aliases)) {
            await writeProjectJournal(account, aliasedProjectJournal(journal, aliases)).catch(
                reportFailure("board-project-alias"),
            );
        }
        void projectManagement.observe().catch(reportFailure("board-project-sync"));
    }

    function aliasedProjectJournal(
        journal: ProjectJournal,
        aliases: ProjectRouteAlias[],
    ): ProjectJournal {
        function key(value: string, id: string | undefined) {
            const owner = projectKeyHost(value);
            return owner && id ? projectKey(canonicalProjectHost(owner), id) : value;
        }
        const bindings = journal.bindings.map((entry) => ({
            ...entry,
            key: key(entry.key, entry.target.id),
        }));
        const intents = journal.intents.map((entry) => ({
            ...entry,
            key: key(entry.key, entry.targetBefore?.id ?? entry.targetId),
        }));
        return { ...journal, revision: journal.revision + 1, aliases, bindings, intents };
    }

    async function readHostProjects(connection: HostConnection) {
        const projects = new Map<string, HostProject>();
        const pages = cursorPages(
            (cursor) => desktop.projects(connection, cursor),
            serviceHostIssue.projectCursor,
        );
        for await (const { data } of pages)
            for (const project of data) projects.set(project.id, project);
        await verifyConnection(connection);
        return projects;
    }

    async function refreshProjects(connection: HostConnection, host: HostSnapshot): Promise<void> {
        try {
            host.projects = await readHostProjects(connection);
            host.projectRead = true;
        } catch (error) {
            host.projectRead = false;
            host.projectError = errorText(error);
        }
    }

    async function refreshLocalMemberships(
        connection: HostConnection,
        host: HostSnapshot,
        owner: SidebarContext,
    ) {
        const ids = new Set<ThreadId>();
        for (const id of host.currentActive)
            if (host.active.get(id)?.projectId === null) ids.add(id);
        for (const id of archiveIds(host))
            if (host.archived.get(id)?.projectId === null) ids.add(id);
        try {
            const data = await desktop.localProjectMemberships(connection, owner, [...ids]);
            requireAccountVisit(owner);
            host.localMemberships = new Map([...ids].map((id) => [id, data?.get(id)]));
            delete host.membershipReadFailed;
        } catch (error) {
            if (!host.membershipReadFailed) reportFailure("board-local-project-read-failed")(error);
            host.membershipReadFailed = true;
        }
    }

    function notice(hostId: HostId, threadId: ThreadId, sideChat = false): void {
        const connection = queueThread(hostId, threadId, true);
        if (connection && sideChat) sideChats.notice(connection, threadId);
    }

    function queueThread(hostId: HostId, threadId: ThreadId, urgent = false) {
        if (hostManagementError(hostId)) return;
        let connection: HostConnection;
        try {
            connection = desktop.capture(hostId);
        } catch {
            return;
        }
        const previous = runtime.runtimeDirty.get(hostId);
        const ids = previous?.epoch === connection.epoch ? previous.ids : new Set<ThreadId>();
        ids.add(threadId);
        runtime.runtimeDirty.set(hostId, {
            epoch: connection.epoch,
            ids,
            urgent: urgent || (previous?.epoch === connection.epoch && previous.urgent),
        });
        return connection;
    }

    function sideIndicatorChanged(thread: ThreadId) {
        let scheduled = false;
        for (const [route, host] of runtime.hosts) {
            if (
                !host.currentActive.has(thread) ||
                !host.active.get(thread)?.nativeIndicators?.hasSideChatError
            )
                continue;
            if (queueThread(route, thread, true)) scheduled = true;
        }
        return scheduled;
    }

    function replyNotice(hostId: HostId, threadId: ThreadId) {
        if (!runtime.settings.recentReplySort || hostManagementError(hostId)) return;
        const connection = runtime.hosts.get(hostId)?.connection;
        if (connection) runtime.replySort.invalidate(connection, threadId);
    }

    function taskChanged(hostId: HostId, watchId: string, paths: string[]) {
        const host = runtime.hosts.get(hostId);
        if (!host?.tasks || host.tasks.store.watchId !== watchId || !isLive(host)) return false;
        let changed = false;
        paths.forEach((path) => {
            const name = typeof path === "string" && path.split(/[\\/]/).at(-1);
            if (!name || name.startsWith(".")) return;
            if (name !== "identity" && !/\.(json|archive|settled)$/.test(name)) return;
            const thread = name.split(".")[0];
            if (isThreadId(thread) && name.endsWith(".json")) queueThread(hostId, thread);
            else directoryChanged(hostId);
            changed = true;
        });
        return changed;
    }

    function dueForReview(hostId: HostId, thread: Thread) {
        const id = encodeCardId(hostId, thread.id);
        const read = currentHistoryRead(hostId, id);
        if (runtime.editing.has(id) || !canWrite(runtime.settings, thread.id)) return false;
        if (!read) return true;
        if (pendingObservation(hostId, id))
            return Date.now() - (read.checkedAt ?? 0) >= activeReviewMs;
        if (read.gap) return false;
        if (read.retry) return read.retry.after <= Date.now();
        return (
            liveExecution(hostId, thread) && Date.now() - (read.checkedAt ?? 0) >= activeReviewMs
        );
    }

    function liveExecution(hostId: HostId, thread: Thread) {
        const read = currentHistoryRead(hostId, encodeCardId(hostId, thread.id));
        return thread.status.type === "active" || read?.phase?.terminal === false;
    }

    function collectDue() {
        runtime.hosts.forEach((host, hostId) => {
            if (!host.tasks || !isLive(host) || taskRouteError(host)) return;
            const order = (row: Thread) =>
                currentHistoryRead(hostId, encodeCardId(hostId, row.id))?.sequence ?? 0;
            const candidates = [...host.active.values()]
                .filter(
                    (thread) =>
                        host.currentActive.has(thread.id) &&
                        !host.tasks?.unverified.has(thread.id) &&
                        dueForReview(hostId, thread),
                )
                .sort((left, right) => order(left) - order(right));
            let remaining = runtime.settings.historyPerPoll;
            for (const thread of candidates) {
                if (liveExecution(hostId, thread) || remaining-- > 0)
                    queueThread(hostId, thread.id);
            }
        });
    }

    function needsDirectory() {
        if (
            !runtime.context ||
            Date.now() < lastCatalog ||
            Date.now() - lastCatalog >= catalogIntervalMs
        )
            return true;
        for (const [route, pending] of runtime.runtimeDirty) {
            const host = runtime.hosts.get(route);
            if (!host?.tasks || host.connection?.epoch !== pending.epoch || taskRouteError(host))
                return true;
            if ([...pending.ids].some((id) => !host.currentActive.has(id))) return true;
        }
        return false;
    }

    async function changedThreads(
        route: HostId,
        host: HostSnapshot,
        { store, unverified }: Pick<NonNullable<HostSnapshot["tasks"]>, "store" | "unverified">,
        versions: Awaited<ReturnType<typeof taskStore.heads>>["versions"],
        ids: Set<ThreadId>,
        context: SidebarContext,
    ) {
        const work: Thread[] = [];
        for (const threadId of ids) {
            const thread = host.active.get(threadId);
            if (!thread || !canWrite(runtime.settings, threadId)) continue;
            const id = encodeCardId(route, threadId);
            const version = versions.get(threadId)?.sequence ?? 0;
            const failure =
                version || runtime.records[id]
                    ? await readTaskVersion(store, threadId, version, accountKey(context), id)
                    : undefined;
            if (failure) unverified.set(threadId, failure);
            else {
                unverified.delete(threadId);
                work.push(thread);
            }
        }
        return work;
    }

    async function checkNotices(context: SidebarContext) {
        const batch = [...runtime.runtimeDirty];
        runtime.runtimeDirty.clear();
        await Promise.all(
            batch.map(async ([route, { epoch, ids }]) => {
                const host = runtime.hosts.get(route);
                const connection = host?.connection;
                if (!connection || !host?.tasks || epoch !== connection.epoch || !isLive(host))
                    return;
                const { store, unverified } = host.tasks;
                try {
                    stagePlacements(route, host, host, ids);
                    const { versions, claims } = await taskStore.heads(store);
                    requireAccountVisit(context);
                    desktop.assertCurrent(connection);
                    host.tasks.claims = claims;
                    const work = await changedThreads(
                        route,
                        host,
                        { store, unverified },
                        versions,
                        ids,
                        context,
                    );
                    await observeBatch(connection, host, context, work, new Map());
                } catch (error) {
                    if (isLive(host)) host.taskError = errorText(error);
                } finally {
                    delete host.priorPlacement;
                }
            }),
        );
        requireAccountVisit(context);
        publishSnapshot();
    }

    function reconcile(tick = false) {
        return enqueueObservation(() => reconcilePending(tick));
    }

    async function reconcilePending(tick: boolean) {
        await runtime.refreshing?.catch(() => undefined);
        signal?.throwIfAborted();
        if (tick) collectDue();
        if (needsDirectory()) return refresh();
        const owner = await freshContext().catch(() => undefined);
        if (!owner) return refresh();
        if (runtime.refreshing) {
            await runtime.refreshing;
            requireAccountVisit(owner);
            if (needsDirectory()) return refresh();
        }
        if (!runtime.runtimeDirty.size || runtime.settings.taskState !== "host") return;
        targeted = checkNotices(owner).finally(() => {
            targeted = undefined;
        });
        return targeted;
    }

    function turnRetry(connection: HostConnection, thread: Thread) {
        const id = encodeCardId(connection.hostId, thread.id);
        const retry = currentHistoryRead(connection.hostId, id)?.retry;
        if (
            retry &&
            retry.version === (runtime.records[id]?.version ?? 0) &&
            retry.hint === observationHint(thread)
        )
            return retry;
        return undefined;
    }

    function stableRead(host: HostSnapshot, connection: HostConnection, thread: Thread) {
        const id = encodeCardId(connection.hostId, thread.id);
        const read = currentHistoryRead(connection.hostId, id);
        const record = runtime.records[id];
        if (
            !read?.stable ||
            read.stable.version !== (record?.version ?? 0) ||
            read.retry ||
            pendingObservation(connection.hostId, id) ||
            pendingHostRead(read) ||
            record?.pendingPhaseKey ||
            (record && needsInputConfirmation(record, read)) ||
            host.tasks?.unverified.has(thread.id) ||
            host.tasks?.claims.get(thread.id)?.settled === false
        )
            return false;
        const age = Date.now() - read.stable.checkedAt;
        if (age < 0 || read.stable.hint !== observationHint(thread)) return false;
        return age < tailReviewMs ? "fresh" : "due";
    }

    function forgetReadOnlyReviews(settings: BoardSettings) {
        if (!settings.writableThreadIds) return;
        for (const [id, read] of runtime.historyReads)
            if (read.review && !canWrite(settings, cardThread(id).threadId)) forgetReview(read);
    }

    function forgetReview(read: HistoryRead) {
        delete read.review;
        reviewRevision++;
    }

    async function reuseHistoryHead(
        connection: HostConnection,
        thread: Thread,
        page: { data: Turn[] },
        sequence: number,
        timeout: number,
    ) {
        const [latest] = page.data;
        const host = runtime.hosts.get(connection.hostId);
        if (!host || stableRead(host, connection, thread) !== "due") return false;
        const read = currentHistoryRead(
            connection.hostId,
            encodeCardId(connection.hostId, thread.id),
        );
        if (!read?.stable || read.stable.head !== historyHead(latest)) return false;
        if (
            latest?.status === "interrupted" &&
            (await desktop.terminalEvidence(connection, thread.id, latest, timeout)) !== true
        )
            return false;
        if (!read.stable) return false;
        if (
            read.review &&
            (page.data.length !== 1 || read.review.text !== reviewExcerpt(latest, latest))
        )
            forgetReview(read);
        read.sequence = sequence;
        read.stable.checkedAt = Date.now();
        return true;
    }

    function unchangedHistory(connection: HostConnection, thread: Thread) {
        const id = encodeCardId(connection.hostId, thread.id);
        const gap = currentHistoryRead(connection.hostId, id)?.gap;
        return (
            gap &&
            gap.hint === observationHint(thread) &&
            independentHistory(connection, thread, id)
        );
    }

    function observeImmediately(connection: HostConnection, thread: Thread, index: number) {
        const id = encodeCardId(connection.hostId, thread.id);
        if (thread.status.type === "active") return true;

        if (index >= 12) return false;
        return (
            thread.updatedAt >= runtime.observationSince - 3 ||
            (thread.status.type === "idle" && !currentHistoryRead(connection.hostId, id))
        );
    }

    async function observeRealtime(
        connection: HostConnection,
        thread: Thread,
        context: SidebarContext,
    ) {
        const id = encodeCardId(connection.hostId, thread.id);
        const previous = currentHistoryRead(connection.hostId, id);
        await observeThread(connection, thread, context);
        if (previous && !previous.retry) return;
        if (
            isCurrentConnection(desktop, connection) &&
            currentHistoryRead(connection.hostId, id)?.turnId !== undefined
        )
            publishSnapshot();
    }

    function observationPriority(
        host: HostSnapshot,
        connection: HostConnection,
        thread: Thread,
        dirty: boolean,
        changed: boolean,
        index: number,
    ) {
        if (dirty) return "now";
        const priority = changed ? undefined : previousPriority(host, connection, thread);
        if (priority) return priority;
        return observeImmediately(connection, thread, index) ? "now" : "history";
    }

    function previousPriority(host: HostSnapshot, connection: HostConnection, thread: Thread) {
        if (unchangedHistory(connection, thread)) return "skip";
        const previous = stableRead(host, connection, thread);
        if (previous === "fresh") return "skip";
        if (previous === "due") return "history";
        const retry = turnRetry(connection, thread);
        if (!retry) return;
        if (retry.after <= Date.now()) return "now";
        host.runtimeError ??= serviceHistoryIssue.checking;
        return "skip";
    }

    async function observeHost(
        connection: HostConnection,
        host: HostSnapshot,
        context: SidebarContext,
        checks: TaskVersionChecks = new Map(),
    ): Promise<void> {
        const pending = runtime.runtimeDirty.get(connection.hostId);
        const dirty = pending?.epoch === connection.epoch ? pending.ids : new Set<ThreadId>();
        runtime.runtimeDirty.delete(connection.hostId);
        const realtime: Thread[] = [];
        const history: Thread[] = [];
        for (const thread of host.active.values()) {
            if (!host.currentActive.has(thread.id) || !canWrite(runtime.settings, thread.id))
                continue;
            const priority = observationPriority(
                host,
                connection,
                thread,
                dirty.has(thread.id),
                checks.has(thread.id),
                realtime.length + history.length,
            );
            if (priority === "now") realtime.push(thread);
            if (priority === "history") history.push(thread);
        }
        await observeBatch(connection, host, context, realtime, checks);
        host.runtimeVerified =
            host.scanComplete === true &&
            !host.taskError &&
            !host.tasks?.unverified.size &&
            !host.runtimeError;
        await readHistory(
            connection,
            host,
            context,
            history.filter((thread) => !host.tasks?.unverified.has(thread.id)),
        );
    }

    async function observeBatch(
        connection: HostConnection,
        host: HostSnapshot,
        context: SidebarContext,
        realtime: Thread[],
        checks: TaskVersionChecks,
    ) {
        const queue = realtime
            .sort(
                (a, b) =>
                    Number(liveExecution(connection.hostId, b)) -
                    Number(liveExecution(connection.hostId, a)),
            )
            .values();
        const observe = async (thread: Thread) => {
            try {
                await observeRealtime(connection, thread, context);
            } catch (error) {
                host.runtimeError = errorText(error);
            }
        };
        const worker = async () => {
            for (const thread of queue) {
                if (!isCurrentConnection(desktop, connection)) return;
                const read = checks.get(thread.id);
                if (read) {
                    checks.delete(thread.id);
                    await read();
                }
                if (!host.tasks?.unverified.has(thread.id)) await observe(thread);
            }
            await checkRemainingVersions(checks);
        };
        const count = Math.min(4, Math.max(realtime.length, checks.size));
        await Promise.all(Array.from({ length: count }, worker));
    }

    function replyThreads(host: HostSnapshot) {
        return [...host.currentActive].flatMap((id) => {
            const thread = host.active.get(id);
            return thread && mainReplyThread(thread) ? [thread] : [];
        });
    }

    async function readHistory(
        connection: HostConnection,
        host: HostSnapshot,
        context: SidebarContext,
        candidates: Thread[],
    ): Promise<void> {
        const { hostId } = connection;
        const sequence = (thread: Thread) =>
            currentHistoryRead(hostId, encodeCardId(hostId, thread.id))?.sequence ?? 0;
        candidates.sort((left, right) => sequence(left) - sequence(right));
        const deadline = performance.now() + historyPollBudgetMs;
        const budget = historyBudget(runtime.settings.historyPerPoll, deadline);
        if (runtime.settings.recentReplySort) {
            const reserve = candidates.length ? Math.floor(runtime.settings.historyPerPoll / 4) : 0;
            const replyBudget = historyBudget(runtime.settings.historyPerPoll - reserve, deadline);
            await runtime.replySort.refresh(connection, replyThreads(host), () =>
                replyBudget() === undefined ? undefined : budget(),
            );
        }
        const queue = candidates.values();
        const worker = async () => {
            for (const thread of queue) {
                const timeout = budget();
                if (timeout === undefined || runtime.runtimeDirty.get(hostId)?.urgent) break;
                try {
                    desktop.assertCurrent(connection);
                    await observeThread(connection, thread, context, timeout);
                } catch (error) {
                    host.historyError = errorText(error);
                }
            }
        };
        await Promise.all([worker(), worker()]);
        const errors = [...host.currentActive].filter(
            (threadId) => runtime.historyReads.get(encodeCardId(hostId, threadId))?.error,
        ).length;
        if (errors) host.historyError = serviceDetailWire.history(errors);
    }

    const rechecking = new Map<string, Promise<void>>();

    async function observeThread(
        connection: HostConnection,
        thread: Thread,
        context: SidebarContext,
        historyTimeout?: number,
    ): Promise<void> {
        const id = encodeCardId(connection.hostId, thread.id);
        if (runtime.editing.has(id)) {
            if (historyTimeout === undefined) notice(connection.hostId, thread.id);
            return;
        }
        const previous = currentHistoryRead(connection.hostId, id);
        const current = runtime.records[id] ?? emptyRecord;
        const retry = turnRetry(connection, thread);
        const check = withInFlight(runtime.editing, id, async () => {
            const result = await readObservedTurn(
                connection,
                thread,
                id,
                current,
                context,
                historyTimeout,
            );
            if (!result) return;
            if (result.verified)
                await recordObservation(
                    connection,
                    context,
                    id,
                    current,
                    result.latest,
                    result.verified,
                );
        }).finally(() => {
            if (
                runtime.context !== context &&
                (!runtime.context ||
                    !(accountVisit in context) ||
                    context[accountVisit] !== activeVisit())
            )
                return;
            if (!isCurrentConnection(desktop, connection)) return;
            runtime.hosts.get(connection.hostId)?.priorPlacement?.states.delete(thread.id);
            const result = currentHistoryRead(connection.hostId, id);
            if (!result || result.gap || !pendingHostRead(result)) return;
            result.retry = {
                hint: observationHint(thread),
                version: current.version,
                after: retry ? Date.now() + taskReadBackoffMs : 0,
            };
        });
        if (
            !previous?.turnId ||
            previous.phaseUncertain ||
            previous.turnId !== previous.phase?.turnId
        )
            return check;
        const verified = check.then(() => {
            requireAccountVisit(context);
            desktop.assertCurrent(connection);
        });
        rechecking.set(id, verified);
        try {
            await verified;
        } finally {
            if (rechecking.get(id) === verified) rechecking.delete(id);
        }
    }

    async function recordObservation(
        connection: HostConnection,
        context: SidebarContext,
        id: string,
        current: CardRecord,
        latest: Turn | undefined,
        verified: { phase: Phase; orderedTurns: string[] },
    ) {
        const pending = pendingObservation(connection.hostId, id);
        if (!pending && pendingDecision(connection.hostId, cardThread(id).threadId)) return;
        if (pending) await publishObservation(connection, context, id, pending);
        const confirmed = pending ? runtime.records[id] : current;
        if (!confirmed) throw new Error(serviceEditIssue.decision);
        const lifecycle = { kind: "observe" as const, currentHead: true, ...verified };
        const changed = decideHostWrite(confirmed, lifecycle);
        if (changed === confirmed) return;
        const { pendingPhaseKey: _pending, ...record } = changed;
        const read = currentHistoryRead(connection.hostId, id);
        const observation = {
            expected: confirmed.version,
            lifecycle,
            record: { ...record, ...saveInput(confirmed, read, latest) },
        };
        runtime.pendingObservations.set(id, observation);
        await publishObservation(connection, context, id, observation);
    }

    async function publishObservation(
        connection: HostConnection,
        context: SidebarContext,
        id: string,
        pending: PendingHostObservation,
    ) {
        const { record, expected, lifecycle } = pending;
        const threadId = cardThread(id).threadId;
        if (
            pendingObservation(connection.hostId, id) !== pending ||
            !canWrite(runtime.settings, threadId) ||
            !confirmedThreads(runtime.hosts.get(connection.hostId))?.has(threadId)
        )
            throw new Error(serviceEditIssue.permissions);
        await commitRecord(context, id, expected, record, { source: connection, lifecycle });
        if (runtime.pendingObservations.get(id) === pending) runtime.pendingObservations.delete(id);
        const read = currentHistoryRead(connection.hostId, id);
        if (read?.stable) read.stable.version = expected + 1;
    }

    function independentHistory(connection: HostConnection, thread: Thread, id: string) {
        const host = runtime.hosts.get(connection.hostId);
        return (
            host?.scanComplete &&
            host.currentActive.has(thread.id) &&
            !host.archived.has(thread.id) &&
            !host.tasks?.claims.has(thread.id) &&
            !runtime.records[id] &&
            !runtime.taskCache.has(id) &&
            !archive.pendingItem(id) &&
            !runtime.ledger.archiveRestores?.[id] &&
            !runtime.ledger.batches.some((batch) => batch.items.some((item) => item.id === id))
        );
    }

    function checkIndexTarget(original: Thread, current: Thread | undefined) {
        if (!current || current.id !== original.id || !sameBranchIdentity(original, current))
            throw threadIdentityError(serviceHistoryIssue.ownership);
        if (
            !indexCandidate(current) ||
            current.updatedAt !== original.updatedAt ||
            current.preview !== original.preview
        )
            throw new Error(serviceEditIssue.activity);
    }

    async function repairHistory(
        connection: HostConnection,
        thread: Thread,
        id: string,
        context: SidebarContext,
        deadline: number,
    ) {
        const ledger = currentTaskTarget(connection, thread.id).id;
        function check() {
            signal?.throwIfAborted();
            requireAccountVisit(context);
            desktop.assertCurrent(connection);
            if (
                currentTaskTarget(connection, thread.id).id !== ledger ||
                !independentHistory(connection, thread, id) ||
                runtime.runtimeDirty.get(connection.hostId)?.ids.has(thread.id) ||
                activeForArchive(connection, thread)
            )
                throw new Error(serviceHistoryIssue.access);
        }
        const left = () => {
            const ms = Math.floor(deadline - performance.now());
            if (ms < 1) throw new Error(serviceHistoryIssue.historyTimeout);
            return ms;
        };
        async function confirm() {
            const { data } = await desktop.list(
                connection,
                false,
                null,
                runtime.settings.pageSize,
                thread.id,
                left(),
            );
            checkIndexTarget(
                thread,
                data.find((row) => row.id === thread.id),
            );
            await verifyConnection(connection, context);
            check();
        }
        check();
        checkIndexTarget(thread, await desktop.read(connection, thread.id, false, left()));
        await confirm();
        const outcome = await indexHistory({
            connection,
            account: accountKey(context),
            visit: requireAccountVisit(context),
            ledger,
            thread,
            deadline,
            check,
        });
        check();
        if (outcome === "waiting") return;
        const page = await desktop.turns(connection, thread.id, "summary", null, left());
        await confirm();
        return { page, outcome };
    }

    async function firstPage(
        connection: HostConnection,
        thread: Thread,
        id: string,
        context: SidebarContext,
        known: boolean,
        timeout?: number,
    ) {
        const deadline = performance.now() + (timeout ?? historyPollBudgetMs);
        const page = await desktop.turns(connection, thread.id, "summary", null, timeout);
        if (
            page.data.length ||
            known ||
            !indexCandidate(thread) ||
            !independentHistory(connection, thread, id)
        )
            return { page, outcome: undefined };
        const outcome = currentHistoryRead(connection.hostId, id)?.indexResult;
        if (outcome && turnRetry(connection, thread)) return { page, outcome };
        return repairHistory(connection, thread, id, context, deadline);
    }

    function failedHistory(
        connection: HostConnection,
        id: string,
        sequence: number,
        known: boolean,
        error: unknown,
    ) {
        if (isCurrentConnection(desktop, connection))
            runtime.historyReads.set(id, {
                ...terminalGuard(currentHistoryRead(connection.hostId, id)),
                sequence,
                epoch: connection.epoch,
                ...(known && { knownTurn: true }),
                identityConflict: identityConflict(error),
                error: errorText(error),
            });
    }

    function waitForChange(
        connection: HostConnection,
        thread: Thread,
        id: string,
        reason?: string,
    ) {
        const read = currentHistoryRead(connection.hostId, id);
        if (read && reason && independentHistory(connection, thread, id))
            read.gap = { hint: observationHint(thread), reason };
    }

    function missingProjection(
        connection: HostConnection,
        thread: Thread,
        id: string,
        sequence: number,
        outcome: IndexResult,
    ) {
        rememberTurnRead(connection, id, undefined, sequence, "unverified", undefined, outcome);
        if (["ready", "threadUnsupported", "disabled", "unsupported", "rejected"].includes(outcome))
            waitForChange(connection, thread, id, indexReasons[outcome]);
        return undefined;
    }

    async function readObservedTurn(
        connection: HostConnection,
        thread: Thread,
        id: string,
        current: CardRecord,
        context: SidebarContext,
        timeout?: number,
    ) {
        const sequence = ++runtime.historySequence;
        const previous = currentHistoryRead(connection.hostId, id);
        let known = hasTurnHistory(current, previous);
        try {
            const result = await firstPage(connection, thread, id, context, known, timeout);
            if (!result) return;
            const { page, outcome } = result;
            const read = page.data[0];
            if (
                timeout !== undefined &&
                (await reuseHistoryHead(connection, thread, page, sequence, timeout))
            )
                return;
            known ||= !!read;
            if (!read && outcome)
                return missingProjection(connection, thread, id, sequence, outcome);
            const check = initialTurnCheck(
                thread,
                page,
                timeout !== undefined && !outcome,
                known,
                current,
                previous?.lastTerminal,
            );
            const inspected =
                check === "verify"
                    ? await inspectLifecycle(connection, thread.id, current, timeout, page)
                    : undefined;
            requireAccountVisit(context);
            desktop.assertCurrent(connection);
            const accepted = acceptHistory(
                connection,
                thread,
                id,
                sequence,
                read,
                inspected,
                check,
            );
            rememberReview(
                previous,
                currentHistoryRead(connection.hostId, id),
                thread,
                page,
                inspected,
            );
            return accepted;
        } catch (error) {
            requireAccountVisit(context);
            failedHistory(connection, id, sequence, known, error);
            throw error;
        }
    }

    function rememberReview(
        previous: HistoryRead | undefined,
        observed: HistoryRead | undefined,
        listed: Thread,
        page: { data: Turn[] },
        inspected: Awaited<ReturnType<typeof inspectLifecycle>> | undefined,
    ) {
        if (observed?.phase?.termination !== "completed" || !canWrite(runtime.settings, listed.id))
            return;
        const thread = inspected?.thread ?? listed;
        const [read] = page.data;
        const confirmed = inspected ? inspected.confirmed : read;
        const text =
            page.data.length === 1 && mainReplyThread(thread) && reviewExcerpt(read, confirmed);
        if (text)
            observed.review = { hint: observed.stable?.hint ?? observationHint(thread), text };
        if (previous?.review?.text !== observed.review?.text) reviewRevision++;
    }

    function acceptHistory(
        connection: HostConnection,
        thread: Thread,
        id: string,
        sequence: number,
        read: Turn | undefined,
        inspected: Awaited<ReturnType<typeof inspectLifecycle>> | undefined,
        check: ReturnType<typeof initialTurnCheck>,
    ) {
        const latest = inspected ? inspected.latest : read;
        if (typeof inspected?.phase === "object") {
            const phase = inspected.phase;
            rememberTurnRead(connection, id, latest, sequence, phase, inspected.thread);
            publishThread(connection.hostId, inspected.thread);
            return { latest, verified: { phase, orderedTurns: inspected.orderedTurns } };
        }
        if (check === "history") {
            rememberTurnRead(connection, id, latest, sequence, undefined, thread);
            return { latest };
        }
        rememberTurnRead(connection, id, latest ?? read, sequence, "unverified");
        if (inspected && sameTurn(latest, read))
            waitForChange(
                connection,
                thread,
                id,
                historicalGap(thread, inspected.thread, latest, inspected.missingEnd === true),
            );
        return;
    }

    function observeInput(
        { hostId }: HostConnection,
        id: string,
        previous: HistoryRead | undefined,
        latest?: Turn,
    ) {
        const record = runtime.records[id] ?? emptyRecord;
        const hint = runtime.taskCache.get(id)?.inputHint;
        const ledger = runtime.hosts.get(hostId)?.tasks?.store.id;
        return readInput(record, previous ?? cachedInput(hint, ledger, record, latest), latest);
    }

    function rememberTurnRead(
        connection: HostConnection,
        id: string,
        latest: Turn | undefined,
        sequence: number,
        phase?: Phase | "unverified",
        thread?: Thread,
        indexResult?: IndexResult,
    ) {
        const { epoch } = connection;
        const stable = stableHead(thread, latest, phase);
        const terminal =
            phase === undefined && thread ? runtimePhase(thread.status, latest) : phase;
        const prior = runtime.historyReads.get(id);
        const previous = prior?.epoch === epoch ? prior : undefined;
        const input = observeInput(connection, id, previous, latest);
        runtime.historyReads.set(id, {
            ...terminalGuard(previous, terminal),
            ...input,
            ...(phase !== "unverified" &&
                latest &&
                finalAnswer(latest) && { previewTurnId: latest.id }),
            ...(indexResult && { indexResult }),
            ...(latest && { knownTurn: true }),
            ...(terminal && typeof terminal === "object" && { phase: terminal }),
            ...(stable && {
                stable: {
                    ...stable,
                    version: runtime.records[id]?.version ?? 0,
                },
            }),
            sequence,
            checkedAt: Date.now(),
            epoch,
            turnId: latest?.id ?? null,
            ...(phase === "unverified" && { phaseUncertain: true }),
        });
    }

    function nativeFlags(thread: Thread, visible: boolean) {
        if (!visible) return;
        const { hasUnreadTurn, hasSideChatError } = thread.nativeIndicators ?? {};
        return {
            ...(hasUnreadTurn === true && { hasUnreadTurn: true }),
            ...(hasSideChatError === true && { hasSideChatError: true }),
        };
    }

    function trustedIdentity(route: HostId, threadId: ThreadId, archived: boolean) {
        return (
            archived || !currentHistoryRead(route, encodeCardId(route, threadId))?.identityConflict
        );
    }

    function buildCard(
        hostId: HostId,
        thread: Thread,
        _context: SidebarContext,
        live: boolean,
        archived = false,
        route = hostId,
    ): Card {
        const id = encodeCardId(hostId, thread.id);
        const record = runtime.records[id] ?? emptyRecord;
        const position = taskPlacement(hostId, thread);
        const state = hostLifecycleState(hostId, thread, record, id, archived);
        const taskRoute = route === hostId;
        const { writable, ...access } = cardAccess(hostId, thread.id, taskRoute);
        const currentActivity = live && taskRoute && !archived;
        const activity = currentActivity
            ? sideChats.activity(hostId, thread.id)
            : emptySideChatActivity;
        const card: Card = {
            ...cardDetails(id, hostId, thread.id, thread.name || thread.preview, record),
            manual: state === "deferred",
            ...(!thread.name?.trim() && { titleFromPreview: true as const }),
            ...(live && {
                accessId: JSON.stringify([
                    activeVisit(),
                    route,
                    runtime.hosts.get(route)?.connection?.epoch,
                    id,
                ]),
            }),
            cwd: thread.cwd,
            ...threadProjectFields(hostId, thread.projectId),
            createdAt: thread.createdAt,
            updatedAt: thread.updatedAt,
            state,
            sideChatActivity: activity,
            ...nativeFlags(thread, currentActivity),
            sectionVersion: scopedSectionVersion(
                position,
                id,
                activeVisit(),
                runtime.hosts.get(route)?.connection,
                live,
            ),
            ...access,
            ...(state === "deferred" ? { deferReason: record.deferred?.reason ?? null } : {}),
            remote: hostId !== "local",
            canOpen: live && trustedIdentity(route, thread.id, archived),
            readOnly: !(live && writable && position.managed && !archived),
            archived,
            presence: live ? "present" : "cachedUnknown",
            catalogCurrent: live,
            followUp: needsInputConfirmation(record, currentHistoryRead(hostId, id)),
            ...archiveCardFields(id, hostId, thread, { live, archived, writable }),
            ...cardObservation(currentHistoryRead(hostId, id)),
        };
        return withProjectAssignment(card, activeVisit(), runtime.hosts.get(hostId));
    }

    function cardDetails(
        id: string,
        hostId: HostId,
        threadId: ThreadId,
        title: string | undefined | null,
        record: CardRecord,
    ) {
        return {
            id,
            accountScope: requiredScope(),
            hostId,
            threadId,
            title: title || serviceWire.untitled,
            ...(!title && { titleMissing: true as const }),
            version: record.version,
            inputVersion: visibleInputVersion(record, currentHistoryRead(hostId, id)),
            note: record.note,
            ordinary: true,
            source: "codex",
            hostLabel: hostLabel(hostId),
        } as const;
    }

    function cardAccess(hostId: HostId, threadId: ThreadId, taskRoute: boolean) {
        const host = runtime.hosts.get(hostId);

        const ready = taskRoute && supportsTaskWrites(hostId) && canEditHostTasks(host, threadId);
        const confirmed = host?.tasks?.confirmedAt;
        return {
            writable: ready && canWrite(runtime.settings, threadId),
            lifecycleManaged: true as const,
            ...(confirmed !== undefined && { taskStateConfirmedAt: confirmed }),
        };
    }

    function archiveCardFields(
        id: string,
        hostId: HostId,
        thread: Thread,
        { live, archived, writable }: { live: boolean; archived: boolean; writable: boolean },
    ) {
        const peer =
            hostId === localHostId && thread.status.type !== "active"
                ? sharedTaskExecution(thread.id)
                : undefined;
        const baseline = currentHistoryRead(hostId, id);
        const { status } = peer?.thread ?? thread;
        const observed = peer ? currentHistoryRead(peer.hostId, peer.id) : baseline;
        const canWrite =
            writable &&
            !archived &&
            !thread.ephemeral &&
            !baseline?.identityConflict &&
            (thread.source !== "exec" || persistentExec(thread));
        return {
            ...executionAccess(status, observed, live, canWrite),
            ...(baseline?.turnId !== undefined && { archiveTurnId: baseline.turnId }),
            ...(baseline?.inputKey !== undefined && { archiveInputKey: baseline.inputKey }),
            legacyArchivePlacement: thread.section?.name === oldArchiveSection,
            canRestore: archived && live && writable,
            archiveRestorePending: !archived && runtime.ledger.archiveRestores?.[id]?.sent === true,
            ...archiveProgress(id, { hostId, threadId: thread.id, archived }),
        };
    }

    function archiveProgress(
        id: string,
        { hostId, threadId, archived }: Pick<Card, "hostId" | "threadId" | "archived">,
    ) {
        const host = runtime.hosts.get(hostId);
        const pending = archive.pendingItem(id);
        const claim = archived ? undefined : host?.tasks?.claims.get(threadId);
        const submitting = archive.submitting(id);
        const archivePending = submitting || Boolean(pending) || Boolean(claim && !claim.settled);
        if (!archivePending) return { archivePending };
        const checked = pending?.checkedAt ?? 0;
        const archiveChecking = submitting || Date.now() - checked * 1000 < nativeRequestTimeoutMs;
        const reason = host?.archiveError ?? host?.error ?? pending?.message;
        return {
            archivePending,
            archiveChecking,
            ...(!archiveChecking && {
                archiveMessage: reason
                    ? serviceDetailWire.archive(reason)
                    : serviceArchiveIssue.pending,
            }),
        };
    }

    function canEditHostTasks(host: HostSnapshot | undefined, threadId: ThreadId) {
        return Boolean(
            host?.tasks &&
                host.tasks.store.connection.epoch === host.connection?.epoch &&
                !taskRouteError(host) &&
                !host.tasks.unverified.has(threadId) &&
                !pendingDecision(host.connection.hostId, threadId) &&
                runtime.settings.taskState !== "migration",
        );
    }

    function requiredContext(): BoardAccountContext {
        signal?.throwIfAborted();
        if (!runtime.context) throw new Error(serviceHostIssue.accountPending);
        return runtime.context;
    }

    function activeVisit(): string {
        return requiredContext()[accountVisit];
    }

    function health(hostId: HostId, host: HostSnapshot | undefined) {
        const connected = isLive(host);
        const bindings =
            connected && runtime.context
                ? sectionBindings(runtime.context, hostId, runtime.settings.mode)
                : [];
        return {
            lastScanAt: Date.now() / 1000,
            lastSuccessAt: host?.lastRead,
            error: host?.error,
            connected,
            scanComplete: connected && host?.scanComplete === true,
            nativeError: undefined,
            deferredSectionError: undefined,
            nativeSections: false,
            nativeVerified: connected,
            sectionBindings: bindings,
            runtimeVerified: connected && host?.runtimeVerified === true,
            runtimeError: host?.runtimeError,
            archiveReadError: host?.archiveError,
            archiveMigrationError: host?.archiveMigrationError,
            archiveMigrationFailures: host?.archiveMigrationFailures,
            taskStateError: taskRouteError(host),
            taskStateConfirmedAt: host?.tasks?.confirmedAt,
            historyError: host?.historyError,
            catalog: {
                complete: connected && host?.projectRead === true,
                cached: !connected || host?.projectRead !== true,
                capturedAt: host?.lastRead,
                error: host?.projectError,
            },
        };
    }

    function incompleteSessions(cards: Card[]) {
        const pending: RecoveringSession[] = [];
        if (![...runtime.hosts.values()].some((host) => host.incomplete.size)) return pending;
        const known = new Set(cards.map(({ id }) => id));
        for (const [route, host] of runtime.hosts) {
            if (!isLive(host)) continue;
            for (const [threadId, title] of host.incomplete) {
                const hostId = canonicalSessionHost(route, threadId);
                const id = encodeCardId(hostId, threadId);
                if (known.has(id)) continue;
                known.add(id);
                pending.push({
                    id,
                    threadId,
                    title,
                    hostId,
                    hostLabel: hostLabel(hostId),
                    reason: serviceHostIssue.incomplete,
                    lastState: null,
                });
            }
        }
        return pending;
    }

    function snapshot(destination?: "desktop-board"): ReturnType<typeof activeSnapshot> & {
        offline?: boolean;
        scanningSessions?: ScanningSession[];
    } {
        if (runtime.context) return activeSnapshot(destination);
        return {
            offline: true,
            accountScope: "",
            hostTaskState: true,
            migrationRequired: false,
            recentResults: false,
            states: visibleStates("four"),
            sessions: [],
            recoveringSessions: [],
            archivedSessions: [],
            health: {
                ...health(localHostId, undefined),
                nativeConnections: false,
                remoteRegistry: [],
                remoteHosts: [],
                unsupportedRemoteHosts: [],
                remoteConnections: [],
            },
            projectCatalog: {
                loaded: false,
                items: [],
                remoteHosts: [],
                error: undefined,
                cached: false,
            },
            recentReplySort: false,
            columnSorts: {},
            pendingDrafts: [],
        };
    }

    function checkingCard(card: Card): Card | undefined {
        const { hostId, threadId, id } = card;
        const host = runtime.hosts.get(hostId);
        const prior = host?.priorPlacement;
        const state = prior?.states.get(threadId);
        if (
            !host ||
            !prior ||
            !state ||
            card.archived ||
            !card.canOpen ||
            host.error ||
            taskRouteError(host) ||
            host.tasks?.store.id !== prior.ledger ||
            !host.currentActive.has(threadId)
        )
            return;
        const issue = host.tasks.unverified.get(threadId);
        const read = currentHistoryRead(hostId, id);
        if ((issue && !issue.reading) || !read || read.error || read.phaseUncertain || read.retry)
            return;
        const { projectAssignmentRevision: _assignment, ...view } = card;
        return {
            ...view,
            state,
            codexStatus: undefined,
            readOnly: true,
            canDefer: false,
            canArchive: false,
            sectionVersion: null,
            archiveReason: serviceHistoryIssue.checkingPhase,
        };
    }

    function recoverySummary(card: Card, reason: string): RecoveringSession {
        const { id, title, hostId, hostLabel } = card;
        const last = runtime.taskCache.get(id);
        const confirmedAt = last?.taskStateConfirmedAt;
        const host = runtime.hosts.get(hostId);
        const retryAt =
            host?.tasks?.unverified.get(card.threadId)?.retryAt ??
            currentHistoryRead(hostId, id)?.retry?.after;
        return {
            id,
            threadId: card.threadId,
            title,
            ...(card.titleMissing && { titleMissing: true }),
            hostId,
            hostLabel,
            reason,
            lastState: last?.state ?? null,
            ...(card.canArchive && { archiveTarget: card }),
            ...(retryAt && retryAt > Date.now() && { retryAt: retryAt / 1000 }),
            ...(confirmedAt !== undefined && { confirmedAt }),
        };
    }

    function desktopReview(card: Card) {
        if (
            card.state !== "review" ||
            card.automaticState !== "review" ||
            card.readOnly ||
            !card.canOpen ||
            !card.accessId ||
            card.archived ||
            card.archivePending ||
            card.archiveRestorePending
        )
            return;
        const { id, hostId, threadId } = card;
        const host = runtime.hosts.get(hostId);
        const thread = host?.active.get(threadId);
        const read = currentHistoryRead(hostId, id);
        if (
            !thread ||
            !read?.review ||
            read.review.hint !== observationHint(thread) ||
            read.previewTurnId !== card.archiveTurnId ||
            read.phase?.termination !== "completed" ||
            thread.status.activeFlags?.length ||
            host?.priorPlacement?.states.has(threadId) ||
            runtime.editing.has(id) ||
            runtime.runtimeDirty.get(hostId)?.ids.has(threadId) ||
            (hostId === localHostId &&
                sharedTaskExecution(threadId, runtime.records[id]?.execution?.turnId))
        )
            return;
        return read.review.text;
    }

    function activeSnapshot(destination?: "desktop-board") {
        const local = runtime.hosts.get(localHostId);
        const states = visibleStates(runtime.settings.mode);
        const boardSessions: Card[] = [];
        const visible = visibleSessions();
        const recoveringSessions = incompleteSessions(visible);
        for (const card of visible) {
            const reason = recoveryReason(card);
            if (reason && !card.canOpen) recoveringSessions.push(recoverySummary(card, reason));
            else {
                const session = snapshotSession((reason && checkingCard(card)) || card);
                const text = !reason && destination === "desktop-board" && desktopReview(session);
                const displayed = text ? { ...session, reviewExcerpt: text } : session;
                boardSessions.push(displayed);
            }
        }
        const history = archiveHistory(runtime.ledger.batches);
        const remoteIds = new Set([
            ...runtime.hosts.keys(),
            ...runtime.legacyCachedCards.map(({ hostId }) => hostId),
            ...boardSessions.map(({ hostId }) => hostId),
        ]);
        const remoteHosts = [...remoteIds]
            .filter(
                (key) =>
                    key !== localHostId &&
                    canonicalSessionHost(key) === key &&
                    !hostManagementError(key),
            )
            .map((key) => ({ hostId: key, hostLabel: hostLabel(key) }));
        return {
            accountScope: requiredScope(),
            hostTaskState: true,
            migrationRequired: runtime.settings.taskState === "migration",
            recentResults: runtime.settings.recentResults === true,
            states,
            sessions: boardSessions,
            recoveringSessions,
            archivedSessions: boardSessions.flatMap((card) => {
                const receipt = card.archived ? history.get(card.id) : undefined;
                if (!card.archived || (!receipt && !card.canOpen)) return [];
                const { archivedAt, checkedAt } = receipt ?? {};
                return [{ ...card, archivedAt, checkedAt }];
            }),
            health: {
                ...health(localHostId, local),
                nativeConnections: true,
                remoteRegistry: remoteHosts,
                remoteHosts,
                unsupportedRemoteHosts: unsupportedRemoteHosts(),
                remoteConnections: remoteHosts.map((host) => ({
                    ...host,
                    ...health(host.hostId, runtime.hosts.get(host.hostId)),
                })),
            },
            projectCatalog: {
                loaded: [...runtime.hosts.values()].some(
                    (host) => host.projectRead || host.projects.size,
                ),
                items: projectCatalog(),
                remoteHosts,
                error: local?.projectError,
                cached: !currentProjectConnection(local),
            },
            recentReplySort: runtime.settings.recentReplySort === true,
            columnSorts: currentColumnSorts(),
            pendingDrafts: unresolvedDrafts(runtime.ledger).filter(
                ({ source }) => source === "legacy",
            ),
        };
    }

    function snapshotSession(card: Card): Card {
        const linked = sessionView(card);
        if (!runtime.settings.recentReplySort || card.archived) return linked;
        const thread = runtime.hosts.get(card.hostId)?.active.get(card.threadId);
        if (thread && !mainReplyThread(thread)) return { ...linked, recentReplyAt: null };
        const recentReplyAt = runtime.replySort.time(card.id);
        return recentReplyAt === undefined ? linked : { ...linked, recentReplyAt };
    }

    function currentColumnSorts() {
        const { columnSorts, recentReplyColumns } = runtime.ledger;
        return boardColumnSorts(
            columnSorts,
            runtime.settings.recentReplySort ? recentReplyColumns : undefined,
        );
    }

    function withLocalProject(card: Card): Card {
        if (
            card.hostId !== localHostId ||
            card.projectId !== null ||
            card.projectIssue ||
            !card.canOpen
        )
            return card;
        const host = runtime.hosts.get(localHostId);
        if (!host || !confirmedThreads(host, card.archived)?.has(card.threadId)) return card;
        const membership = host.localMemberships?.get(card.threadId);
        const projectId =
            membership?.kind === "project" && host.projects.has(membership.projectId)
                ? membership.projectId
                : null;
        const pending =
            !host.localMemberships?.has(card.threadId) ||
            host.membershipReadFailed ||
            (membership && membership.kind !== "projectless" && !projectId);
        if (!pending && !projectId) return card;
        const { projectAssignmentRevision: _revision, ...view } = card;
        return {
            ...view,
            projectId,
            ...(pending && { projectIssue: serviceHostIssue.projectPending }),
        };
    }

    function sessionView(session: Card): Card {
        const card = withLocalProject(session);
        const url = sessionLinkUrl(card.hostId, card.threadId);
        if (!url || card.archived) return card;
        if (card.canOpen && confirmedThreads(runtime.hosts.get(card.hostId))?.has(card.threadId))
            return { ...card, sessionLink: { url } };
        const unavailable =
            card.hostId !== localHostId && !desktop.connected(card.hostId)
                ? "disconnected"
                : "unconfirmed";
        return { ...card, sessionLink: { unavailable } };
    }

    function visibleSessions(): Card[] {
        const context = requiredContext();
        requiredScope();
        const discovered = discoveredCards(context);
        for (const card of runtime.taskCache.values()) {
            if (
                discovered.has(card.id) ||
                !isLive(runtime.hosts.get(card.hostId)) ||
                hostManagementError(card.hostId) ||
                canonicalSessionHost(card.hostId, card.threadId) !== card.hostId
            )
                continue;
            const { inputHint: _input, ...cached } = card;
            discovered.set(card.id, {
                ...cached,
                state: activePlacement(migratedState(card.state)),
                canRestore: false,
                ...offlineCardAccess,
                ...archiveProgress(card.id, card),
            });
        }
        return [...discovered.values()];
    }

    function discoveredCards(context: SidebarContext) {
        const cards = new Map<string, Card>();
        const rank = (route: HostId) =>
            route === localHostId ? 0 : 1 + Number(isRemoteControl(route));
        const sorted = [...runtime.hosts].sort(([left], [right]) => rank(left) - rank(right));
        for (const [route, host] of sorted) {
            for (const card of hostCards(route, host, context)) {
                if (!cards.has(card.id) || (!cards.get(card.id)?.canOpen && card.canOpen))
                    cards.set(card.id, card);
            }
        }
        return cards;
    }

    function* hostCards(route: HostId, host: HostSnapshot, context: SidebarContext) {
        if (!isLive(host)) return;
        const project = (thread: Thread, archived: boolean) => {
            const directory = archived ? currentArchives(host) : host.currentActive;
            const present = directory?.has(thread.id) === true;
            const hostId = canonicalSessionHost(route, thread.id);
            return buildCard(hostId, thread, context, present, archived, route);
        };
        for (const thread of host.active.values()) yield project(thread, false);
        for (const thread of host.archived.values())
            if (!host.active.has(thread.id)) yield project(thread, true);
    }

    function projectCatalog() {
        return [...projectRoutes()].flatMap(([hostId, [route, host]]) => {
            const cached = !currentProjectConnection(host);
            return [...host.projects.values()].map((project) => ({
                id: projectKey(hostId, project.id),
                hostId,
                hostLabel: hostLabel(hostId),
                remote: hostId !== "local",
                label: project.name,
                paths: project.roots.map(({ path }) => path),
                cached,
                canCreate: !cached && route === hostId,
                ...(hostId === "local" ? {} : { origin: "targetServer" as const }),
            }));
        });
    }

    function unverifiedTaskReason(host: HostSnapshot, threadId: ThreadId): string | undefined {
        const error = taskRouteError(host);
        if (error) return error;
        if (!host.tasks || host.tasks.store.connection.epoch !== host.connection?.epoch)
            return serviceHostIssue.ledger;
        const issue = host.tasks.unverified.get(threadId);
        if (issue)
            return issue.reading
                ? serviceHostIssue.checkingTasks
                : serviceHostIssue.unreadableTasks;
        return undefined;
    }

    function activeRecoveryReason(hostId: HostId, threadId: ThreadId): string | undefined {
        if (runtime.settings.taskState !== "host") return;
        const host = runtime.hosts.get(hostId);
        if (!host || !confirmedThreads(host)?.has(threadId))
            return host?.error ?? serviceHostIssue.list;
        const issue = unverifiedTaskReason(host, threadId);
        if (issue) return issue;
        const thread = host.active.get(threadId);
        const id = encodeCardId(hostId, threadId);
        const record = runtime.records[id] ?? emptyRecord;
        return hostLifecycleState(hostId, thread, record, id)
            ? undefined
            : historyReason(currentHistoryRead(hostId, id));
    }

    function recoveryReason(card: Card) {
        if (!card.archived) return activeRecoveryReason(card.hostId, card.threadId);
        return !card.canOpen ? serviceHostIssue.archive : undefined;
    }

    function target(id: string) {
        const card = visibleSessions().find((row) => row.id === id);
        if (!card) throw new Error(unavailableCard(id));
        if (!card.canOpen) throw new Error(serviceHostIssue.origin);
        return { card, connection: captureCardRoute(card) };
    }

    function captureCardRoute(card: Card): HostConnection {
        const routes = new Set([card.hostId, ...runtime.hosts.keys()]);
        for (const route of routes)
            if (
                canonicalSessionHost(route, card.threadId) === card.hostId &&
                confirmedThreads(runtime.hosts.get(route), card.archived)?.has(card.threadId)
            )
                return desktop.capture(route);
        throw new Error(serviceHostIssue.cache);
    }

    function requireAccount(account: string): void {
        if (!runtime.context || account !== accountKey(runtime.context))
            throw new Error(serviceHostIssue.account);
    }

    function requireAccountVisit(owner: SidebarContext): string {
        const visit = runtime.context?.[accountVisit];
        if (!visit || !(accountVisit in owner) || owner[accountVisit] !== visit)
            throw new Error(serviceHostIssue.account);
        return visit;
    }

    function requiredScope(): string {
        if (runtime.accountScope === null) throw new Error(serviceHostIssue.accountPending);
        return runtime.accountScope;
    }

    function nativeSectionVersion(
        id: string,
        version: string | null,
        connection: HostConnection,
    ): string {
        const suffix = sectionScopeSuffix(id, connection, activeVisit());
        if (version?.endsWith(suffix)) return `${version.slice(0, -suffix.length)}]`;
        throw new Error(serviceEditIssue.card);
    }

    async function freshContext(
        expected: SidebarContext = requiredContext(),
    ): Promise<BoardAccountContext> {
        const account = accountKey(expected);
        requireAccountVisit(expected);
        const context = await readAccount();
        const visit = requireAccountVisit(expected);
        if (account !== accountKey(context)) {
            withdrawAccount(runtime.context);
            throw new Error(serviceHostIssue.account);
        }
        return bindAccountVisit(context, visit);
    }

    async function verifyConnection(connection: HostConnection, owner?: SidebarContext) {
        await freshContext(owner);
        desktop.assertCurrent(connection);
    }

    function checkVisibleTurn(connection: HostConnection, threadId: ThreadId) {
        const id = encodeCardId(connection.hostId, threadId);
        const observed = currentHistoryRead(connection.hostId, id);
        return (latest: Turn | undefined) => {
            if (latest || !observed?.knownTurn || !isCurrentConnection(desktop, connection)) return;
            if (currentHistoryRead(connection.hostId, id) !== observed) return;
            observed.phaseUncertain = true;
            delete observed.stable;
            notice(connection.hostId, threadId);
            publishSnapshot();
        };
    }

    async function inspectThread(connection: HostConnection, id: ThreadId) {
        const thread = await desktop.read(connection, id, false);
        const latest = (await desktop.turns(connection, id, "summary")).data[0];
        return { thread, latest };
    }

    async function lifecycleHead(
        connection: HostConnection,
        id: ThreadId,
        timeout?: number,
        initial?: { data: Turn[] },
    ) {
        const page = initial ?? (await desktop.turns(connection, id, "summary", null, timeout));
        const latest = page.data[0];
        if (latest && (!latest.id || page.data.slice(1).some((turn) => turn.id === latest.id)))
            throw new Error(serviceEditIssue.turn);
        return { latest, orderedTurns: latest ? [latest.id] : [] };
    }

    async function inspectLifecycle(
        connection: HostConnection,
        id: ThreadId,
        current: CardRecord,
        timeout?: number,
        initial?: { data: Turn[] },
    ) {
        const observedOn = {
            scope: requiredScope(),
            ledger: currentTaskTarget(connection, id).id,
            thread: id,
            visit: activeVisit(),
            route: connection.hostId,
            epoch: connection.epoch,
        };
        const before = await desktop.read(connection, id, false, timeout);
        const { latest, orderedTurns } = await lifecycleHead(connection, id, timeout, initial);
        requirePersistentIdentity(connection, before);
        if (before.source === "exec" && !validExecInput(latest)) {
            if (!initial) throw new Error(serviceEditIssue.input);
            await confirmTurn(connection, id, latest, timeout);
            return { thread: before, latest, phase: "unverified" as const, orderedTurns };
        }
        const correction = await verifyCorrection(connection, id, current, latest, timeout);
        const end = await readBoundary(connection, id, latest, before.status, timeout);
        const boundary = end === "missing" ? undefined : end;
        const thread = await desktop.read(connection, id, false, timeout);
        const confirmed = await confirmTurn(connection, id, latest, timeout);
        assertObservation(connection, thread, observedOn);
        const first = hostEditEvidence(before.status, latest, boundary);
        const last = hostEditEvidence(thread.status, latest, boundary);
        const evidence = bindPhase(last, observedOn, correction);
        const prior = currentHistoryRead(
            connection.hostId,
            encodeCardId(connection.hostId, id),
        )?.lastTerminal;
        const ordered = validHeadTransition(current, prior, evidence, orderedTurns);
        const phase = verifiedPhase(
            ordered && sameHistoryBranch(before, thread),
            first,
            last,
            evidence,
        );
        const missingEnd = end === "missing" && observationHint(before) === observationHint(thread);
        const head = ordered ? latest : undefined;
        return { thread, latest: head, confirmed, phase, orderedTurns, missingEnd };
    }

    function assertObservation(
        connection: HostConnection,
        thread: Thread,
        observedOn: NonNullable<Phase["observedOn"]>,
    ) {
        desktop.assertCurrent(connection);
        if (observedOn.visit !== activeVisit()) throw new Error(serviceHostIssue.account);
        if (currentTaskTarget(connection, thread.id).id !== observedOn.ledger)
            throw new Error(serviceEditIssue.host);
        requirePersistentIdentity(connection, thread);
    }

    function requirePersistentIdentity(connection: HostConnection, actual: Thread) {
        const listed = runtime.hosts.get(connection.hostId)?.active.get(actual.id);
        if (listed?.source !== "exec" && actual.source !== "exec") return;
        if (!listed || !persistentExec(actual) || !sameBranchIdentity(listed, actual))
            throw threadIdentityError(serviceEditIssue.identity);
    }

    function sameHistoryBranch(before: Thread, after: Thread) {
        return sameBranchIdentity(before, after) && before.updatedAt === after.updatedAt;
    }

    function sameBranchIdentity(before: Thread, after: Thread) {
        return (
            before.sessionId === after.sessionId &&
            before.forkedFromId === after.forkedFromId &&
            before.path === after.path &&
            sameJsonValue(before.source, after.source)
        );
    }

    async function verifyCorrection(
        connection: HostConnection,
        id: ThreadId,
        current: CardRecord,
        turn?: Turn,
        timeout?: number,
    ) {
        const previous = current.execution;
        if (
            !previous?.terminal ||
            previous.termination ||
            previous.state !== "blocked" ||
            turn?.status !== "completed" ||
            turn.id !== previous.turnId
        )
            return;
        const input = turnInput(turn);
        if (
            !input ||
            input !== current.inputKey ||
            current.pendingPhaseKey ||
            archiveProgress(encodeCardId(connection.hostId, id), {
                hostId: connection.hostId,
                threadId: id,
                archived: false,
            }).archivePending
        )
            return;
        if ((await desktop.terminalEvidence(connection, id, turn, timeout)) !== true) return;
        const latest = (await desktop.turns(connection, id, "summary", null, timeout)).data[0];
        if (latest?.status !== "completed" || turnInput(latest) !== input) return;
        return { input, version: current.version };
    }

    function bindPhase(
        evidence: EditEvidence,
        observedOn: NonNullable<Phase["observedOn"]>,
        correction?: Phase["correction"],
    ): EditEvidence {
        return typeof evidence === "object"
            ? { ...evidence, observedOn, ...(correction && { correction }) }
            : evidence;
    }

    function confirmedStop(connection: HostConnection, thread: ThreadId, turn: string) {
        const id = encodeCardId(connection.hostId, thread);
        const previous = runtime.records[id]?.execution;
        if (previous?.turnId === turn && previous.termination === "user-stop") return true;
        const stop = stoppedTurns.get(id);
        return (
            stop?.visit === activeVisit() && stop.epoch === connection.epoch && stop.turn === turn
        );
    }

    async function readBoundary(
        connection: HostConnection,
        id: ThreadId,
        turn: Turn | undefined,
        status: Thread["status"],
        timeout?: number,
    ) {
        if (
            !turn ||
            (turn.status !== "interrupted" &&
                !(status.type === "systemError" && turn.status === "failed"))
        )
            return;
        const end = await desktop.terminalEvidence(connection, id, turn, timeout);
        if (end !== true) return end === "missing" ? ("missing" as const) : undefined;
        if (turn.status === "interrupted" && confirmedStop(connection, id, turn.id))
            return "user-stop" as const;
        return turn.status;
    }

    async function confirmTurn(
        connection: HostConnection,
        id: ThreadId,
        latest: Turn | undefined,
        timeout?: number,
    ) {
        const { data } = await desktop.turns(connection, id, "summary", null, timeout);
        if (sameTurn(latest, data[0]))
            return data.length === 1 && historyHead(latest) === historyHead(data[0])
                ? data[0]
                : undefined;
        notice(connection.hostId, id);
        throw new NewInputError(serviceEditIssue.changed);
    }

    function refreshTaskConflict(
        target: ReturnType<typeof currentTaskTarget>,
        thread: ThreadId,
        version: number,
    ) {
        const tasks = runtime.hosts.get(target.connection.hostId)?.tasks;
        if (tasks?.store === target && version > 0)
            tasks.unverified.set(thread, { version, retryAt: 0 });
        return refresh().catch(() => undefined);
    }

    const hostEdits = new Map<string, ReturnType<typeof updateCard>>();

    async function updateSession(input: Edit) {
        const edit = { ...input, intent: readSessionIntent(input) };
        return updateHostSession(edit);
    }

    function editRoute(edit: Edit) {
        const { hostId, threadId: thread } = cardThread(edit.id);
        if (!supportsTaskWrites(hostId)) throw new Error(serviceHostIssue.route);
        const id = encodeCardId(canonicalSessionHost(hostId, thread), thread);
        const { card, connection } = activeTarget(id);
        requireEditableCard(card);
        const target = currentTaskTarget(connection, thread);
        const origin = id === edit.id ? target : currentTaskTarget(desktop.capture(hostId), thread);
        function verifyRoute() {
            desktop.assertCurrent(origin.connection);
            desktop.assertCurrent(connection);
            if (
                canonicalSessionHost(hostId, thread) !== connection.hostId ||
                currentTaskTarget(origin.connection, thread) !== origin ||
                currentTaskTarget(connection, thread) !== target
            )
                throw new Error(serviceHostIssue.routeChanged);
        }
        return { id, thread, connection, target, origin, verifyRoute };
    }

    async function updateHostSession(edit: Edit) {
        const { id, thread, connection, target, origin, verifyRoute } = editRoute(edit);
        const owner = requiredContext();
        const operation = await hostEditOperation(origin, edit, thread);
        verifyRoute();
        const pending = JSON.stringify([
            requireAccountVisit(owner),
            connection.epoch,
            origin.connection.epoch,
            operation.id,
        ]);
        const active = hostEdits.get(pending);
        if (active) return active;
        if (runtime.editing.has(id)) throw new Error(serviceEditIssue.saving);
        const save = withInFlight(runtime.editing, id, async () => {
            await verifyConnection(connection, owner);
            const receipt = await taskStore.readOperation(target, operation, runtime.records[id]);
            requireAccountVisit(owner);
            verifyRoute();
            if (!receipt) {
                if (id !== edit.id) throw new Error(serviceEditIssue.route);
                return updateCard(edit, operation);
            }
            await verifyActiveTarget(id, connection, owner);
            verifyRoute();
            rememberRecord(accountKey(owner), id, receipt.latest, true);
            const current = activeTarget(id).card;
            publishSnapshot();
            return { ok: true as const, session: sessionView(current) };
        });
        hostEdits.set(pending, Promise.resolve(save));
        try {
            return await save;
        } catch (error) {
            if (isTaskConflict(error))
                await refreshTaskConflict(target, thread, runtime.records[id]?.version ?? 0);
            throw error;
        } finally {
            hostEdits.delete(pending);
        }
    }

    function requireEditableCard(card: Card) {
        if (card.readOnly) throw new Error(serviceEditIssue.readOnly);
    }

    async function rejectChangedHead(
        card: Card,
        connection: HostConnection,
        context: SidebarContext,
        current: CardRecord,
        { latest, thread, phase, orderedTurns }: Awaited<ReturnType<typeof inspectLifecycle>>,
    ): Promise<never> {
        const confirmed = typeof phase === "object";
        rememberTurnRead(
            connection,
            card.id,
            latest,
            ++runtime.historySequence,
            confirmed ? phase : "unverified",
            thread,
        );
        if (confirmed) {
            publishThread(card.hostId, thread);
            await recordObservation(connection, context, card.id, current, latest, {
                phase,
                orderedTurns,
            });
        }
        notice(card.hostId, card.threadId);
        publishSnapshot();
        throw new Error(serviceEditIssue.card);
    }

    function sharedTurnBusy(card: Pick<Card, "hostId" | "threadId">) {
        if (card.hostId !== localHostId) return false;
        const peer = sharedTaskExecution(card.threadId);
        return peer?.thread.status.type === "active";
    }

    function requireCurrentIntent(intent: SessionIntent, card: Card, evidence: EditEvidence) {
        if (intent === "edit-defer-reason" && card.state !== "deferred")
            throw new Error(serviceEditIssue.expired);
        if ((intent === "defer" || intent === "edit-defer-reason") && sharedTurnBusy(card))
            throw new Error(serviceEditIssue.running);
        if (
            intent === "resume-automatic" &&
            card.state !== "deferred" &&
            typeof evidence === "object"
        )
            throw new Error(serviceEditIssue.notDeferred);
    }

    async function resolveEdit(edit: Edit) {
        const { card, connection } = activeTarget(edit.id);
        requireEditableCard(card);
        if (!sameCardRevision(edit, card)) throw new Error(serviceEditIssue.card);
        const context = await freshContext();
        const current = runtime.records[edit.id] ?? emptyRecord;
        const seen = currentHistoryRead(card.hostId, card.id);
        const checkTurn = checkVisibleTurn(connection, card.threadId);
        const lifecycle = await inspectLifecycle(connection, card.threadId, current);
        const { thread: before, latest, phase: evidence } = lifecycle;
        const confirmed = await verifyActiveTarget(edit.id, connection, context);
        requireEditableCard(confirmed);
        checkTurn(latest);
        const from = taskPlacement(card.hostId, before);
        if (!sameCardRevision(confirmed, card) || !from.managed)
            throw new Error(serviceEditIssue.card);
        if (differentHead(seen, latest) && edit.intent !== "resume-automatic")
            await rejectChangedHead(card, connection, context, current, lifecycle);
        requireCurrentIntent(edit.intent, confirmed, evidence);
        return {
            card,
            connection,
            context,
            before,
            from,
            latest,
            current,
            evidence,
            orderedTurns: lifecycle.orderedTurns,
        };
    }

    async function updateCard(edit: Edit, operation?: HostEditOperation) {
        const { intent } = edit;
        const resolved = await resolveEdit(edit);
        const { card, connection, context, before, current, from, evidence, latest } = resolved;
        const { record, lifecycle } = editHostRecord(edit, resolved, intent, from);
        if (!sameJsonValue(current, record))
            await commitRecord(context, card.id, current.version, record, {
                source: connection,
                lifecycle,
                operation,
            });
        if (typeof evidence === "object") {
            rememberTurnRead(
                connection,
                card.id,
                latest,
                ++runtime.historySequence,
                evidence,
                before,
            );
            notice(card.hostId, card.threadId);
        }
        publishThread(card.hostId, before);
        publishSnapshot();
        return {
            ok: true as const,
            session: sessionView(buildCard(card.hostId, before, context, true)),
        };
    }

    function editHostRecord(
        edit: Edit,
        { current, card, evidence, latest, orderedTurns }: Awaited<ReturnType<typeof resolveEdit>>,
        intent: SessionIntent,
        position: Placement,
    ) {
        const lifecycle: HostLifecycleWrite = {
            kind: "intent",
            intent,
            currentHead: true,
            evidence,
            orderedTurns,
            scope: position.version,
            ...(edit.deferReason !== undefined && { reason: edit.deferReason }),
            at: Date.now() / 1000,
        };
        const changed = decideHostWrite(current, lifecycle);
        if (intent === "edit-defer-reason") return { lifecycle, record: changed };
        return {
            lifecycle,
            record: {
                ...changed,
                ...(typeof evidence === "object" &&
                    saveInput(
                        current,
                        currentHistoryRead(card.hostId, card.id),
                        latest,
                        intent !== "resume-automatic",
                    )),
                note: edit.note?.trim() ?? current.note,
            },
        };
    }

    function rememberRecord(account: string, id: string, record: CardRecord, shared = false) {
        requireAccount(account);
        if (!shared || (runtime.records[id]?.version ?? 0) < record.version)
            runtime.records[id] = record;
        const pending = runtime.pendingObservations.get(id);
        if (pending && record.version > pending.expected) runtime.pendingObservations.delete(id);
    }

    function requireWritableRoute(
        hostId: HostId,
        threadId: ThreadId,
        operation: HostEditOperation,
    ) {
        if (pendingDecision(hostId, threadId)) throw new Error(serviceEditIssue.unsaved);
        if (canonicalSessionHost(hostId, threadId) !== hostId)
            throw new Error(serviceHostIssue.routeChanged);
        if (
            (operation.intent === "defer" || operation.intent === "edit-defer-reason") &&
            sharedTurnBusy({ hostId, threadId })
        )
            throw new Error(serviceEditIssue.running);
    }

    async function commitHostRecord(
        id: string,
        record: CardRecord,
        owner: SidebarContext,
        source?: HostConnection,
        lifecycle?: HostLifecycleWrite,
        operation?: HostEditOperation,
    ) {
        const { hostId, threadId } = cardThread(id);
        const connection = source ?? desktop.capture(hostId);
        if (connection.hostId !== hostId) throw new Error(serviceHostIssue.writeRoute);
        desktop.assertCurrent(connection);
        const target = currentTaskTarget(connection, threadId);
        const account = accountKey(owner);
        const beforeCommit = () => {
            const visit = requireAccountVisit(owner);
            const phase =
                lifecycle?.kind === "observe"
                    ? lifecycle.phase
                    : lifecycle?.kind === "intent"
                      ? lifecycle.evidence
                      : undefined;
            if (typeof phase === "object" && phase.observedOn?.visit !== visit)
                throw new Error(serviceEditIssue.stale);
            checkRouteBeforeWrite(connection, threadId);
            if (operation) requireWritableRoute(hostId, threadId, operation);
        };
        try {
            const confirmed = await taskStore.write(
                target,
                threadId,
                record,
                runtime.records[id],
                lifecycle,
                beforeCommit,
                operation,
            );
            requireAccountVisit(owner);
            if (operation) desktop.assertCurrent(connection);
            rememberRecord(account, id, confirmed, true);
            if (hostId !== localHostId && canonicalSessionHost(hostId, threadId) === localHostId)
                rememberRecord(account, encodeCardId(localHostId, threadId), confirmed, true);
        } catch (error) {
            if (!operation && isTaskConflict(error))
                void refreshTaskConflict(target, threadId, record.version - 1);
            throw error;
        }
        publishSnapshot();
    }

    async function commitRecord(
        context: SidebarContext,
        id: string,
        expected: number,
        draft: CardDraft,
        {
            source,
            lifecycle,
            operation,
        }: {
            operation?: HostEditOperation | undefined;
            source?: HostConnection;
            lifecycle?: HostLifecycleWrite | undefined;
        } = {},
    ): Promise<void> {
        await freshContext(context);
        if (source) desktop.assertCurrent(source);
        const record = { ...draft, version: expected + 1 };
        return commitHostRecord(id, record, context, source, lifecycle, operation);
    }

    function publishThread(hostId: HostId, thread: Thread): void {
        const host = runtime.hosts.get(hostId);
        const listed = host?.active.get(thread.id);
        if (listed && !sameBranchIdentity(listed, thread))
            host?.priorPlacement?.states.delete(thread.id);
        host?.scanWrites?.add(thread.id);
        host?.active.set(thread.id, thread);
    }

    function publishRestoredThread(hostId: HostId, thread: Thread): void {
        const host = runtime.hosts.get(hostId);
        host?.archived.delete(thread.id);
        host?.currentActive.add(thread.id);
        publishThread(hostId, thread);
    }

    async function moveAndRead(
        context: SidebarContext,
        connection: HostConnection,
        before: Thread,
        from: LogicalSectionId | null,
        destination: LogicalSectionId,
        stage: "board-archive-section-move",
    ) {
        if (!supportsTaskWrites(connection.hostId)) throw new Error(serviceHistoryIssue.readOnly);
        checkRouteBeforeWrite(connection, before.id);
        await desktop.move(connection, context, before.id, from, destination);
        const { hostId } = connection;
        const after = await desktop.read(connection, before.id, false);
        const fresh = await freshContext(context);
        const expected = fresh.sections.find(({ id }) => id === destination)?.hostSectionIds?.[
            hostId
        ];
        const confirmed = expected !== undefined && after.section?.id === expected;
        ports.proof(stage, {
            hostId,
            threadId: before.id,
            from: before.section?.id ?? null,
            to: expected ?? null,
            readBack: after.section?.id ?? null,
            confirmed,
        });
        return { after, fresh, confirmed };
    }

    function activeTarget(id: string) {
        const selected = target(id);
        const { card } = selected;
        if (card.archived) throw archivedSessionError();
        if (card.archivePending) throw new Error(serviceEditIssue.archive);
        return selected;
    }

    async function open(
        id: string,
        besideBoard = false,
        boardRoute?: string,
        dispatch?: (target: LocalConversationTarget) => Promise<void>,
    ) {
        const { card, connection } = activeTarget(id);
        const context = await freshContext();
        const session = await desktop.read(connection, card.threadId, false);
        requirePersistentIdentity(connection, session);
        await requireActiveThread(connection, context, card.threadId);
        requireAccountVisit(context);
        confirmActiveRoute(id, connection);
        const destination = {
            accountId: context.accountId,
            userId: context.userId,
            hostId: connection.hostId,
            threadId: card.threadId,
        };
        if (dispatch) {
            await dispatch(destination);
        } else {
            await desktop.navigate({
                kind: "open",
                ...destination,
                ...(besideBoard ? { besideBoard: true } : {}),
                ...(boardRoute && { boardRoute }),
            });
        }
        requireAccountVisit(context);
        return destination;
    }

    async function verifyActiveTarget(
        id: string,
        connection: HostConnection,
        context: SidebarContext,
    ) {
        await requireActiveThread(connection, context, cardThread(id).threadId);
        return confirmActiveRoute(id, connection);
    }

    function confirmActiveRoute(id: string, connection: HostConnection) {
        const current = activeTarget(id);
        if (
            current.connection.hostId !== connection.hostId ||
            current.connection.epoch !== connection.epoch
        )
            throw new Error(serviceEditIssue.connection);
        return current.card;
    }

    async function requireActiveThread(
        connection: HostConnection,
        context: SidebarContext,
        id: ThreadId,
    ) {
        const presence = await threadPresence(connection, context, id);
        if (presence === "archived") {
            queueArchiveRead();
            throw archivedSessionError();
        }
        if (presence !== "active") throw new Error(serviceEditIssue.presence);
    }

    async function threadPresence(
        connection: HostConnection,
        context: SidebarContext,
        id: ThreadId,
    ) {
        const active = await listedThread(connection, false, id);
        const archived = !active && (await listedThread(connection, true, id));
        await verifyConnection(connection, context);
        if (active) return "active";
        if (archived) return "archived";
        return "unknown";
    }

    function archivedSessionError() {
        return new Error(serviceEditIssue.archived);
    }

    async function titleTarget(id: string, account: string, visit: string) {
        const { connection } = activeTarget(id);
        const context = requiredContext();
        const client = desktop.windowClient(connection);
        function check() {
            requireAccountVisit(context);
            desktop.assertCurrent(connection);
            const card = confirmActiveRoute(id, connection);
            if (
                !client ||
                !visit ||
                card.accessId !== visit ||
                card.accountScope !== account ||
                card.readOnly ||
                !card.catalogCurrent ||
                card.hostId !== connection.hostId ||
                card.presence !== "present" ||
                desktop.windowClient(connection) !== client
            )
                throw new Error(serviceEditIssue.access);
            return card;
        }
        check();
        await verifyActiveTarget(id, connection, context);
        const card = check();
        return {
            client,
            card,
            check,
            async recent() {
                check();
                const result = await desktop.turns(
                    connection,
                    card.threadId,
                    "summary",
                    null,
                    4500,
                    6,
                );
                check();
                return result.data;
            },
            refresh() {
                if (!isCurrentConnection(desktop, connection)) return;
                notice(connection.hostId, card.threadId);
                void reconcile().catch(reportFailure("board-title-read-failed"));
            },
        };
    }

    async function preview(id: string) {
        const { card, connection } = activeTarget(id);
        const context = await freshContext();
        const result = await previewReply(desktop, connection, card.threadId);
        await verifyActiveTarget(id, connection, context);
        return result;
    }

    function findProject(id: string) {
        const owner = projectKeyHost(id);
        if (owner) requireManagedHost(owner);
        for (const [hostId, host] of runtime.hosts) {
            const project = [...host.projects.values()].find(
                (row) => projectKey(hostId, row.id) === id,
            );
            if (!project) continue;
            if (!currentProjectConnection(host)) throw new Error(serviceEditIssue.cached);
            return { hostId, project };
        }
        throw new Error(serviceEditIssue.project);
    }

    function draftTarget(request: { hostId?: string; projectId?: string | null }) {
        const selected = request.projectId ? findProject(request.projectId) : null;
        const hostId = draftHost(desktop, request.hostId, selected?.hostId);
        return {
            hostId,
            projectId: selected?.project.id ?? null,
            roots: selected?.project.roots.map(({ path }) => path) ?? [],
        };
    }

    function persistDraft(record: DraftRecord): Promise<DraftRecord> {
        return ledger.change((old) => ({ next: stageDraft(old, record), result: record }));
    }

    function resetDraft(input: DraftInput) {
        const draft = unresolvedDrafts(runtime.ledger).find(
            ({ project, requestId }) =>
                project === input.projectId && requestId === input.requestId,
        );
        if (!input.confirmed || !draft) throw new Error(serviceEditIssue.resume);
        return persistDraft({ ...draft, stage: "abandoned" }).then(() => ({ ok: true }));
    }

    type DraftPresenter = {
        show(connection: HostConnection): void | Promise<void>;
        owner?: { route: string; close(): void };
    };

    async function resumeDraft(input: DraftInput, draft: DraftRecord, presenter?: DraftPresenter) {
        const owner = requiredContext();
        const requestId = draft.requestId;
        const pending = { ok: false, pending: true, requestId } as const;
        if (input.requestId !== requestId || !draft.threadId) {
            return { ...pending, error: serviceEditIssue.legacy };
        }
        const { hostId } = findProject(draft.project);
        if (input.hostId && input.hostId !== hostId) throw new Error(serviceHostIssue.connection);
        const card = visibleSessions().find(
            (row) => row.hostId === hostId && row.threadId === draft.threadId,
        );
        if (!card) return { ...pending, error: serviceEditIssue.missing };
        const connection = captureCardRoute(card);
        await open(card.id, presenter !== undefined, presenter?.owner?.route);
        await verifyConnection(connection, owner);
        await persistDraft({ ...draft, stage: "opened" });
        await presenter?.show(connection);
        return { ok: true as const, requestId };
    }

    async function launchDraft(
        input: DraftInput,
        owner: SidebarContext,
        presenter?: DraftPresenter,
        record?: DraftRecord,
    ) {
        const { accountId, userId } = await freshContext(owner);
        const target = draftTarget(input);
        const connection = desktop.capture(target.hostId);
        const result = await desktop.navigate({
            kind: "new",
            accountId,
            userId,
            ...(presenter?.owner && { boardRoute: presenter.owner.route }),
            ...target,
        });
        await verifyConnection(connection, owner);
        const draftId = confirmedDraftId(target.hostId, result);
        if (record && result !== "registration") await persistDraft({ ...record, stage: "opened" });
        if (target.projectId !== null && draftId) {
            void assignNewLocalThread(owner, connection, draftId, target.projectId).catch(
                reportFailure("board-new-project-assignment-failed"),
            );
        }
        if (presenter && result !== "registration") await presenter.show(connection);
        else (presenter?.owner?.close ?? ports.closePage)();
        return {
            ok: true as const,
            registration: result === "registration",
            ...(input.operationId ? { operationId: input.operationId } : {}),
        };
    }

    async function boundLocalThread(
        owner: SidebarContext,
        connection: HostConnection,
        draftId: string,
    ) {
        const result = await desktop.navigate({
            kind: "draft",
            accountId: owner.accountId,
            userId: owner.userId,
            draftId,
        });
        if (result === null) return;
        if (typeof result !== "string") throw new Error(serviceEditIssue.draft);
        const { hostId, threadId } = cardThread(result);
        if (hostId !== connection.hostId) throw new Error(serviceEditIssue.draftHost);
        return threadId;
    }

    async function assignNewLocalThread(
        owner: SidebarContext,
        connection: HostConnection,
        draftId: string,
        projectId: string,
    ) {
        const threadId = await boundLocalThread(owner, connection, draftId);
        if (!threadId) return;
        const before = await waitForUnassignedThread(owner, connection, threadId);
        if (!before) return;
        const { project } = findProject(projectId);
        const target = (await readHostProjects(connection)).get(project.id);
        if (!target) return;
        const roots = target.roots.map(({ path }) => path);
        if (!(await desktop.matchesLocalProjectRoot(before.cwd, roots))) return;
        const membership = await localMembership(connection, owner, threadId);
        if (membership && (membership.kind !== "project" || membership.projectId !== target.id))
            return;
        await requireActiveThread(connection, owner, threadId);
        const latest = await desktop.read(connection, threadId, false);
        if (latest.projectId !== null || latest.cwd !== before.cwd) return;
        await confirmProject(owner, connection, connection.hostId, latest, target.id);
    }

    async function localMembership(
        connection: HostConnection,
        owner: SidebarContext,
        id: ThreadId,
    ) {
        const memberships = await desktop.localProjectMemberships(connection, owner, [id]);
        requireAccountVisit(owner);
        return memberships?.get(id);
    }

    async function waitForUnassignedThread(
        owner: SidebarContext,
        connection: HostConnection,
        threadId: ThreadId,
    ) {
        for (let attempt = 0; attempt < 20; attempt++) {
            await freshContext(owner);
            const before = await desktop.read(connection, threadId, false);
            if (
                !interactiveThread(before) ||
                !canWrite(runtime.settings, threadId) ||
                before.projectId !== null
            )
                return;
            if ((await desktop.turns(connection, threadId, "summary")).data.length) return before;
            await whileActive(
                signal,
                () => new Promise<void>((resolve) => afterDelay(signal, 250, resolve)),
            );
        }
        throw new Error(serviceEditIssue.first);
    }

    async function create(input: DraftInput, presenter?: DraftPresenter): Promise<DraftResult> {
        const owner = requiredContext();
        requireRequestedHost(input.hostId);
        const { projectId, operationId } = input;
        const draft = unresolvedDrafts(runtime.ledger).find(
            ({ project, source }) => project === projectId && source === "legacy",
        );
        if (draft) return resumeDraft(input, draft, presenter);
        if (input.requestId) throw new Error(serviceEditIssue.finished);
        if (!operationId) return launchDraft(input, owner, presenter);
        if (!projectId || !/^[0-9a-f-]{36}$/i.test(operationId))
            throw new Error(serviceEditIssue.operation);
        if (input.hostId && projectKeyHost(projectId) !== input.hostId)
            throw new Error(serviceHostIssue.connection);
        return trackDraft(input, owner, projectId, operationId, presenter);
    }

    async function trackDraft(
        input: DraftInput,
        owner: SidebarContext,
        projectId: string,
        operationId: string,
        presenter?: DraftPresenter,
    ) {
        const key = JSON.stringify([accountKey(owner), operationId]);
        const opening = runtime.openingDrafts.get(key);
        const existing = opening
            ? undefined
            : runtime.ledger.pendingDrafts?.find(({ requestId }) => requestId === operationId);
        const boundProject = opening?.projectId ?? existing?.project;
        if (boundProject !== undefined && boundProject !== projectId)
            throw new Error(serviceEditIssue.reused);
        if (opening) return opening.result;
        if (existing?.stage === "opened") return { ok: true as const, operationId };
        const result = persistDraft({
            project: projectId,
            requestId: operationId,
            stage: "starting",
            threadId: null,
            source: "native",
        }).then((record) =>
            launchDraft(input, owner, presenter, record).catch((error: unknown) => ({
                ok: false as const,
                pending: true as const,
                operationId,
                error: errorText(error),
            })),
        );
        runtime.openingDrafts.set(key, { projectId, result });
        try {
            return await result;
        } finally {
            runtime.openingDrafts.delete(key);
        }
    }

    async function assign(id: string, projectId: string, revision: unknown): Promise<{ ok: true }> {
        const { card, connection } = activeTarget(id);
        const known = runtime.hosts.get(card.hostId)?.localMemberships?.get(card.threadId);
        if (revision !== projectAssignmentRevision(connection, card, activeVisit(), known))
            throw new Error(serviceEditIssue.confirmation);
        const { hostId, project } = findProject(projectId);
        validateProjectAssignment(card, hostId, project);
        const context = await freshContext();
        const target = (await readHostProjects(connection)).get(project.id);
        if (!target) throw new Error(serviceEditIssue.project);
        const membership = await localMembership(connection, context, card.threadId);
        if (membership && membership.kind !== "projectless")
            throw new Error(serviceEditIssue.assignment);
        await verifyActiveTarget(id, connection, context);
        const before = await desktop.read(connection, card.threadId, false);
        if (before.cwd !== card.cwd) throw new Error(serviceEditIssue.assignment);
        const current = activeTarget(id);
        if (
            revision !==
                projectAssignmentRevision(
                    current.connection,
                    current.card,
                    activeVisit(),
                    membership,
                ) ||
            (before.projectId === null && revision !== current.card.projectAssignmentRevision)
        )
            throw new Error(serviceEditIssue.confirmation);
        validateProjectAssignment(current.card, hostId, target);
        await confirmProject(context, connection, hostId, before, target.id);
        return { ok: true };
    }

    async function confirmProject(
        owner: SidebarContext,
        connection: HostConnection,
        hostId: HostId,
        before: Thread,
        projectId: string,
    ) {
        if (before.projectId !== null && before.projectId !== projectId)
            throw new Error(serviceEditIssue.assignment);
        requireAccountVisit(owner);
        let actual = before;
        if (before.projectId !== projectId) {
            const fields = { threadId: before.id, projectId };
            const failure = await desktop
                .writeThread(connection, "thread/metadata/update", fields)
                .catch((error: unknown) => error);
            actual = await desktop.read(connection, before.id, false);
            if (actual.projectId !== projectId || actual.cwd !== before.cwd)
                throw new Error(unconfirmed(failure, serviceEditIssue.pending));
        }
        await verifyConnection(connection, owner);
        publishThread(hostId, actual);
    }

    async function writeLedger(update: LedgerWrite): Promise<void> {
        const context = await freshContext();
        const account = accountKey(context);
        const receipt = await ports.writeLedger(account, update);
        if (runtime.context?.[accountVisit] !== context[accountVisit]) {
            await reloadCurrentLedger(account).catch(reportFailure("board-ledger-reload-failed"));
            if (receipt.committed && update.next !== update.expected) throw expiredLedgerReceipt();
            throw new Error(serviceHostIssue.account);
        }
        runtime.ledger = receipt.ledger;
        if (!receipt.committed) throw new Error(serviceEditIssue.ledger);
    }

    async function reloadCurrentLedger(account: string) {
        const current = runtime.context;
        if (!current || accountKey(current) !== account) return;
        const latest = await ports.loadLedger(account);
        if (runtime.context?.[accountVisit] !== current[accountVisit]) return;
        runtime.ledger = latest;
        publishSnapshot();
    }

    function rejectExpiredArchive(owner: BoardAccountContext, rejection: ArchiveRejection) {
        return settleAccountArchive(owner, { kind: "archive", ...rejection }).catch(
            reportFailure("board-archive-rejection-failed"),
        );
    }

    function settleAccountArchive(owner: BoardAccountContext, settlement: ArchiveSettlement) {
        const account = accountKey(owner);
        return enqueueLedger(async () => {
            await ports.settleLedger(account, settlement);
            await reloadCurrentLedger(account);
        });
    }

    function sortColumn(requested: SortPreference & { state: string }) {
        const { state } = requested;
        if (
            !Object.hasOwn(visibleStates(runtime.settings.mode), state) ||
            (requested.field === "recent_reply_at" && !runtime.settings.recentReplySort) ||
            !supportsColumnSort(requested.field, requested.direction)
        )
            throw new Error(serviceEditIssue.sort);
        return ledger.change((old) => {
            const preference = nextColumnSort(requested, old.columnSorts[state]);
            const stored = { ...preference, field: "updated_at" as const };
            const recent = { ...old.recentReplyColumns };
            if (runtime.settings.recentReplySort) {
                if (preference.field === "recent_reply_at") recent[state] = true;
                else delete recent[state];
            }
            return {
                next: {
                    ...old,
                    columnSorts: { ...old.columnSorts, [state]: stored },
                    ...(Object.keys(recent).length || old.recentReplyColumns
                        ? { recentReplyColumns: recent }
                        : {}),
                },
                result: { ok: true, state, preference },
            };
        });
    }

    async function archivableTarget(id: string, source: HostConnection) {
        const checking = rechecking.get(id);
        if (checking) await checking;
        const { card, connection } = target(id);
        if (connection.hostId !== source.hostId || connection.epoch !== source.epoch)
            throw new ArchivePreconditionError(serviceArchiveIssue.connection);
        if (!card.canArchive || runtime.editing.has(id))
            throw new ArchivePreconditionError(card.archiveReason ?? serviceArchiveIssue.updating);
        return card;
    }

    function archiveOwner(
        { accountId, userId }: SidebarContext,
        { hostId }: HostConnection,
        threadId: ThreadId,
    ) {
        return { accountId, userId, hostId, threadId };
    }

    function activeForArchive(connection: HostConnection, thread: Thread, turn?: Turn) {
        const peer = connection.hostId === localHostId && sharedTaskExecution(thread.id);
        return (
            thread.status.type === "active" ||
            !!(peer && peer.thread.status.type === "active") ||
            turn?.status === "inProgress" ||
            Boolean(
                thread.status.activeFlags?.some(
                    (flag) => flag === "waitingOnApproval" || flag === "waitingOnUserInput",
                ),
            )
        );
    }

    async function verifyArchiveEligibility(
        item: ArchiveItem,
        connection: HostConnection,
        owner: BoardAccountContext,
        interactive: boolean,
    ) {
        const card = await archivableTarget(item.id, connection);
        const last = currentHistoryRead(connection.hostId, item.id);
        if (last) delete last.stable;
        const thread = await requireArchivablePresence(
            connection,
            await freshContext(owner),
            card.threadId,
        );
        if (item.turnId === undefined && thread.updatedAt !== item.updatedAt)
            throw new NewInputError(serviceArchiveIssue.updated);
        const result = await desktop.nativeArchive(connection, {
            ...archiveOwner(owner, connection, card.threadId),
            action: "prepare",
            interactive,
            active: activeForArchive(connection, thread),
        });
        if (result.status !== "approved")
            throw new ArchivePreconditionError(
                result.status === "rejected" ? result.message : serviceArchiveIssue.confirmation,
            );
        requireAccountVisit(owner);
        return result.impact;
    }

    async function requireArchivablePresence(
        connection: HostConnection,
        context: SidebarContext,
        id: ThreadId,
    ) {
        const thread = await listedThread(connection, false, id);
        const archived = !thread && (await listedThread(connection, true, id));
        await verifyConnection(connection, context);
        if (archived) throw new ArchivePreconditionError(serviceArchiveIssue.archived);
        if (!thread || thread.ephemeral)
            throw new ArchivePreconditionError(serviceArchiveIssue.unconfirmed);
        requirePersistentIdentity(connection, thread);
        return thread;
    }

    async function verifySummaryArchive(
        item: ArchiveItem,
        card: Card,
        connection: HostConnection,
        context: BoardAccountContext,
    ) {
        const known = runtime.hosts.get(connection.hostId)?.active.get(card.threadId);
        if (!known || item.turnId !== undefined || known.updatedAt !== item.updatedAt)
            throw new ArchivePreconditionError(serviceArchiveIssue.target);
        const record = runtime.records[item.id] ?? emptyRecord;
        const position = taskPlacement(card.hostId, known);
        await verifyHostRevision(connection, card.threadId, record);
        if (!sameCardRevision(item, { ...card, sectionVersion: position.version }))
            throw new NewInputError(serviceArchiveIssue.card);
        const listed = await requireArchivablePresence(connection, context, card.threadId);
        if (
            !sameHistoryBranch(known, listed) ||
            listed.preview !== known.preview ||
            listed.projectId !== known.projectId ||
            listed.cwd !== known.cwd
        )
            throw new NewInputError(serviceArchiveIssue.before);
        return {
            context,
            active: activeForArchive(connection, listed),
            sideChat: !!(listed.parentThreadId || listed.attachedToThreadId),
        };
    }

    async function verifyArchive(
        item: ArchiveItem,
        connection: HostConnection,
        owner: BoardAccountContext,
    ) {
        const card = await archivableTarget(item.id, connection);
        const context = await freshContext(owner);
        if (card.archiveTurnId === undefined && recoveryReason(card))
            return verifySummaryArchive(item, card, connection, context);
        return verifyArchiveTurn(item, card, connection, context);
    }
    async function verifyArchiveTurn(
        item: ArchiveItem,
        card: Card,
        connection: HostConnection,
        context: BoardAccountContext,
    ) {
        const checkTurn = checkVisibleTurn(connection, card.threadId);
        const { thread: before, latest } = await inspectThread(connection, card.threadId);
        requireAccountVisit(context);
        checkTurn(latest);
        requirePersistentIdentity(connection, before);
        const position = taskPlacement(card.hostId, before);
        const record = runtime.records[item.id] ?? emptyRecord;
        await verifyHostRevision(connection, card.threadId, record);
        if (!sameCardRevision(item, { ...card, sectionVersion: position.version }))
            throw new NewInputError(serviceArchiveIssue.state);
        verifyArchiveInput(item, latest, currentHistoryRead(connection.hostId, item.id)?.knownTurn);
        const after = await desktop.read(connection, card.threadId, false);
        requirePersistentIdentity(connection, after);
        const confirmed = (await desktop.turns(connection, card.threadId, "summary")).data[0];
        checkTurn(confirmed);
        if (!sameTurn(confirmed, latest)) throw new NewInputError(serviceArchiveIssue.latest);
        verifyArchiveInput(item, confirmed);
        if (!sameHistoryBranch(before, after)) throw new NewInputError(serviceArchiveIssue.changed);
        if (taskPlacement(card.hostId, after).version !== position.version)
            throw new ArchivePreconditionError(serviceArchiveIssue.position);
        const listed = await requireArchivablePresence(connection, context, card.threadId);
        if (item.turnId === undefined && listed.updatedAt !== item.updatedAt)
            throw new NewInputError(serviceArchiveIssue.during);
        return {
            context,
            active:
                activeForArchive(connection, after, confirmed) ||
                activeForArchive(connection, listed),
            sideChat: !!(after.parentThreadId || after.attachedToThreadId),
        };
    }

    function verifyArchiveInput(item: ArchiveItem, latest: Turn | undefined, priorTurn?: boolean) {
        if (!latest && item.turnId === undefined && priorTurn)
            throw new ArchivePreconditionError(serviceArchiveIssue.snapshot);

        if (item.turnId !== undefined && item.turnId !== (latest?.id ?? null))
            throw new NewInputError(serviceArchiveIssue.newTurn);
        if (item.inputKey !== undefined && item.inputKey !== turnInput(latest))
            throw new NewInputError(serviceArchiveIssue.newInput);
        if (
            item.turnId === undefined &&
            item.updatedAt !== undefined &&
            (latest?.startedAt ?? 0) > item.updatedAt
        )
            throw new NewInputError(serviceArchiveIssue.newTurn);
    }

    function written(result: ArchiveReply) {
        if (result.status === "rejected") throw new ArchivePreconditionError(result.message);
        if (result.status !== "done") throw new Error(serviceArchiveIssue.native);
        return result;
    }

    async function verifyHostRevision(
        connection: HostConnection,
        threadId: ThreadId,
        record?: CardRecord,
    ) {
        await taskStore.verify(currentTaskTarget(connection, threadId), threadId, record);
    }

    async function archiveThread(
        item: ArchiveItem,
        connection: HostConnection,
        owner: BoardAccountContext,
        approved: ArchiveImpact | undefined,
        beforeWrite?: (target: { hostId: HostId; threadId: ThreadId }) => void,
    ) {
        let releaseClaim: (() => Promise<void>) | undefined;
        let submitStarted = false;
        try {
            requireAccountVisit(owner);
            const card = await archivableTarget(item.id, connection);
            releaseClaim = await claimThreadArchive(connection, card.threadId, owner);
            if (!approved) throw new ArchivePreconditionError(serviceArchiveIssue.approval);
            const { context, active, sideChat } = await verifyArchive(item, connection, owner);
            requireAccountVisit(owner);
            checkRouteBeforeWrite(connection, card.threadId);
            beforeWrite?.({ hostId: connection.hostId, threadId: card.threadId });
            submitStarted = true;
            const target = archiveOwner(owner, connection, card.threadId);
            const result = await desktop.nativeArchive(connection, {
                ...target,
                action: "archive",
                approved,
                active,
                sideChat,
            });
            const { undoToken } = written(result);
            await freshContext(context);
            return verifyArchiveUndo(connection, owner, card.threadId, undoToken, releaseClaim);
        } catch (error) {
            if (submitStarted && !definiteArchiveFailure(error)) throw error;
            if (releaseClaim) await releaseClaim();
            throw archivePrecondition(error);
        }
    }

    function verifyArchiveUndo(
        connection: HostConnection,
        owner: BoardAccountContext,
        threadId: ThreadId,
        undoToken: string | undefined,
        settle: () => Promise<void>,
    ) {
        if (!undoToken) return;
        return async () => {
            requireAccountVisit(owner);
            const receipt = await desktop.nativeArchive(connection, {
                ...archiveOwner(owner, connection, threadId),
                action: "read-undo",
                undoToken,
            });
            requireAccountVisit(owner);
            if (receipt.status !== "undone" || !(await listedThread(connection, false, threadId)))
                return false;
            requireAccountVisit(owner);
            if (await listedThread(connection, true, threadId)) return false;
            await verifyConnection(connection, owner);
            await settle();
            await verifyConnection(connection, owner);
            return true;
        };
    }

    async function claimThreadArchive(
        connection: HostConnection,
        threadId: ThreadId,
        owner: BoardAccountContext,
    ) {
        const store = currentTaskTarget(connection, threadId);
        const claim = await taskStore.archiveClaim(store, threadId, () => {
            requireAccountVisit(owner);
            checkRouteBeforeWrite(connection, threadId);
        });
        if (runtime.context?.[accountVisit] === owner[accountVisit])
            runtime.hosts.get(connection.hostId)?.tasks?.claims.set(threadId, claim);
        return () => taskStore.settleArchiveClaim(store, claim);
    }

    function definiteArchiveFailure(error: unknown) {
        return error instanceof ArchivePreconditionError || isDefiniteNativeWriteFailure(error);
    }

    function acceptArchiveDirectory(host: HostSnapshot, archived: Map<ThreadId, Thread>) {
        for (const id of archived.keys()) {
            if (host.currentActive.has(id)) archived.delete(id);
            else host.active.delete(id);
        }
        host.archived = archived;
        host.archiveStatus = "confirmed";
    }

    async function reconcileActiveArchives(connection: HostConnection, host: HostSnapshot) {
        const owner = requiredContext();
        const cutoff = (Date.now() - nativeRequestTimeoutMs) / 1000;
        for (const batch of archive.batches()) {
            if (batch.finishedAt === null || batch.finishedAt > cutoff) continue;
            for (const item of batch.items) {
                if (item.status !== "pending" || item.archivedAt !== undefined) continue;
                await checkUnconfirmedArchive(connection, host, owner, batch.id, item);
            }
        }
    }

    async function checkUnconfirmedArchive(
        connection: HostConnection,
        host: HostSnapshot,
        owner: BoardAccountContext,
        batch: string,
        item: ArchiveItem,
    ) {
        const { hostId, threadId } = cardThread(item.id);
        if (hostId !== connection.hostId || !host.currentActive.has(threadId)) return;
        if (archive.submitting(item.id) || !host.tasks) return;
        const claim = host.tasks.claims.get(threadId);
        if (!(await listedThread(connection, false, threadId))) return;
        if (await listedThread(connection, true, threadId)) return;
        await verifyConnection(connection, owner);
        if (host !== runtime.hosts.get(hostId) || archive.pendingItem(item.id) !== item) return;
        if (claim)
            await taskStore.settleArchiveClaim(currentTaskTarget(connection, threadId), claim);
        await verifyConnection(connection, owner);
        await archive.rejectUnconfirmed(batch, item);
    }

    async function reconcileArchiveDirectory({ hostId }: HostConnection, host: HostSnapshot) {
        const confirmed = Array.from(archiveIds(host), (id) => encodeCardId(hostId, id));
        await archive.reconcile(new Set(confirmed));
        if (!host.tasks) return;
        for (const threadId of archiveIds(host)) {
            const { claims, store } = host.tasks;
            const claim = claims.get(threadId);
            if (!claim || claim.settled) continue;
            await taskStore.settleArchiveClaim(store, claim).catch((error: unknown) => {
                host.taskError = errorText(error);
            });
        }
    }

    async function isArchived(id: string): Promise<boolean> {
        const owner = requiredContext();
        const { hostId, threadId } = cardThread(id);
        let connection: HostConnection;
        let archived: Map<ThreadId, Thread>;
        try {
            connection = desktop.capture(hostId);
            archived = await listedThreads(connection, true);
        } catch (error) {
            throw new ArchiveReadUnavailable(errorText(error));
        }
        await freshContext(owner);
        try {
            desktop.assertCurrent(connection);
        } catch (error) {
            throw new ArchiveReadUnavailable(errorText(error));
        }
        const verified = archived.has(threadId);
        const host = runtime.hosts.get(hostId);
        if (!host) return verified;
        if (verified) host.currentActive.delete(threadId);
        acceptArchiveDirectory(host, archived);
        if (verified) await reconcileArchiveDirectory(connection, host);
        return verified;
    }

    async function readArchived(id: string) {
        const { card, connection } = target(id);
        if (!card.archived) throw new Error(serviceArchiveIssue.unknown);
        const context = await freshContext();
        await requireArchivedThread(connection, context, card.threadId);
        const thread = await desktop.read(connection, card.threadId, true);
        await requireArchivedThread(connection, context, card.threadId);
        return {
            turns: thread.turns.map(({ id: turnId, status, items }) => ({
                id: turnId,
                status,
                messages: items.flatMap((item) => {
                    const text =
                        item.type === "userMessage"
                            ? item.content
                                  ?.filter(({ type }) => type === "text")
                                  .map((content) => content.text ?? "")
                                  .join("\n")
                            : item.type === "agentMessage"
                              ? item.text
                              : undefined;
                    return text?.trim() ? [{ id: item.id, role: item.type, text }] : [];
                }),
            })),
        };
    }

    async function requireArchivedThread(
        connection: HostConnection,
        context: SidebarContext,
        id: ThreadId,
    ) {
        const archived = await listedThread(connection, true, id);
        await verifyConnection(connection, context);
        if (!archived) {
            queueArchiveRead();
            throw new Error(serviceArchiveIssue.stillArchived);
        }
    }

    function replaceRestoreIntent(
        ledger: BoardLedger,
        id: string,
        expected: ArchiveRestore | undefined,
        intent: ArchiveRestore | undefined,
    ): BoardLedger {
        if (!sameJsonValue(ledger.archiveRestores?.[id], expected)) return ledger;
        const next = { ...ledger.archiveRestores };
        if (intent) next[id] = intent;
        else delete next[id];
        return { ...ledger, archiveRestores: next };
    }

    function archiveRestoreIntent(
        owner: BoardAccountContext,
        id: string,
        expected: ArchiveRestore | undefined,
        intent: ArchiveRestore | undefined,
    ) {
        requireAccountVisit(owner);
        return ledger.replace((old) => {
            const next = replaceRestoreIntent(old, id, expected, intent);
            if (next === old) throw restoreRefused(serviceArchiveIssue.reservation);
            return next;
        });
    }

    function restoreState(card: Card): BoardState | null {
        const receipt = archive.confirmedItem(card.id);
        if (!receipt) return null;
        const state = receipt.state ?? card.state;
        if (!state || !Object.hasOwn(visibleStates(runtime.settings.mode), state)) return "review";
        return state;
    }

    function restoreRefused(message: string) {
        return Object.assign(new Error(message), { restoreRefused: true });
    }

    async function activeArchiveDirectory(connection: HostConnection) {
        const active = await listedThreads(connection, false);
        desktop.assertCurrent(connection);
        return active;
    }

    async function readRestored(
        owner: BoardAccountContext,
        connection: HostConnection,
        threadId: ThreadId,
    ) {
        const active = await listedThread(connection, false, threadId);
        await verifyConnection(connection, owner);
        return active;
    }

    async function sendRestore(
        owner: BoardAccountContext,
        connection: HostConnection,
        { id, threadId }: Card,
        previous: ArchiveRestore | undefined,
        reservation: ArchiveRestore & { attemptId: string },
    ): Promise<{ error: unknown } | undefined> {
        let committed = false;
        let dispatched = false;
        try {
            await archiveRestoreIntent(owner, id, previous, reservation);
            committed = true;
            await requireArchivedThread(connection, owner, threadId);
            requireAccountVisit(owner);
            desktop.assertCurrent(connection);
            requireRestoreAccess(id, connection);
            dispatched = true;
            written(
                await desktop.nativeArchive(connection, {
                    ...archiveOwner(owner, connection, threadId),
                    action: "restore",
                }),
            );
        } catch (error) {
            if (dispatched && !definiteArchiveFailure(error)) return { error };
            if (committed || isExpiredLedgerReceipt(error))
                await settleAccountArchive(owner, {
                    kind: "restore",
                    id,
                    attemptId: reservation.attemptId,
                }).catch(reportFailure("board-restore-rejection-failed"));
            requireAccountVisit(owner);
            if (dispatched) throw restoreRefused(errorText(error));
            throw error;
        }
        return undefined;
    }

    async function unarchiveOnce(
        owner: BoardAccountContext,
        connection: HostConnection,
        card: Card,
        previous: ArchiveRestore | undefined,
    ) {
        const { id, threadId } = card;
        const existing = await readRestored(owner, connection, threadId);
        if (existing)
            return { thread: existing, reservation: previous?.sent ? previous : undefined };
        if (previous?.sent) throw new Error(serviceArchiveIssue.restorePending);
        await requireArchivedThread(connection, owner, threadId);
        await verifyHostRevision(connection, threadId, runtime.records[id]);
        const state = previous ? previous.state : restoreState(card);
        const reservation = {
            state,
            sent: true as const,
            attemptId: crypto.randomUUID(),
            ...(previous && { preservePlacement: true as const }),
        };
        const failure = await sendRestore(owner, connection, card, previous, reservation);
        const restored = await readRestored(owner, connection, threadId);
        if (restored) return { thread: restored, reservation };
        if (failure) throw failure.error;
        throw new Error(serviceArchiveIssue.active);
    }

    async function restoreArchived(id: string, owner: BoardAccountContext) {
        const key = JSON.stringify([accountKey(owner), id]);
        if (runtime.restoring.has(key)) throw new Error(serviceArchiveIssue.restoring);
        try {
            return await withInFlight(runtime.restoring, key, () => restoreArchivedOnce(id, owner));
        } finally {
            publishSnapshot();
        }
    }

    function requireRestoreAccess(id: string, source?: HostConnection) {
        const { card, connection } = target(id);
        if (
            connection.hostId !== card.hostId ||
            (source &&
                (connection.hostId !== source.hostId || connection.epoch !== source.epoch)) ||
            !supportsTaskWrites(connection.hostId) ||
            !canWrite(runtime.settings, card.threadId) ||
            !canEditHostTasks(runtime.hosts.get(card.hostId), card.threadId)
        )
            throw restoreRefused(serviceArchiveIssue.readOnly);
        return { card, connection };
    }

    async function restoreArchivedOnce(id: string, owner: BoardAccountContext) {
        requireAccountVisit(owner);
        const { card, connection } = requireRestoreAccess(id);
        const previous = runtime.ledger.archiveRestores?.[id];
        if (!previous && !card.archived) throw restoreRefused(serviceArchiveIssue.unknown);
        const { thread: restored, reservation } = await unarchiveOnce(
            owner,
            connection,
            card,
            previous,
        );
        await freshContext(owner);
        requireAccountVisit(owner);
        desktop.assertCurrent(connection);
        publishRestoredThread(card.hostId, restored);
        await observeThread(connection, restored, owner).catch(
            reportFailure("board-restored-observation"),
        );
        requireAccountVisit(owner);
        if (!reservation) return { restored: true };
        try {
            await archiveRestoreIntent(owner, id, reservation, undefined);
            return { restored: true };
        } catch (error) {
            requireAccountVisit(owner);
            return {
                restored: true,
                message: serviceDetailWire.restored(restored.section?.name, errorText(error)),
            };
        }
    }

    async function requestArchive(
        path: string,
        body: object | undefined,
        scope?: string,
        boardRoute?: string,
        interactive = false,
    ) {
        const owner = await freshContext().catch((error: unknown) => {
            if (path === "/api/archive") throw new ArchivePreconditionError(errorText(error));
            throw error;
        });
        if (scope !== undefined && scope !== requiredScope())
            throw new Error(serviceHostIssue.account);
        const args = body as
            | (Partial<ArchiveTarget> & { attemptId?: string; batchId?: unknown })
            | undefined;
        if (path === "/api/archive-batches" && (!body || !Object.keys(body).length))
            return { batches: visibleArchiveBatches() };
        if (!args?.id) throw new Error(serviceArchiveIssue.batch);
        switch (path) {
            case "/api/archive-batches/check":
                return checkVisibleArchiveBatch(args.id);
            case "/api/archive":
                if (args.batchId === undefined && args.attemptId && args.updatedAt !== undefined)
                    return {
                        item: publicArchiveItem(
                            await submitArchive(
                                args as ArchiveTarget,
                                args.attemptId,
                                interactive,
                                boardRoute,
                            ),
                        ),
                    };
                break;
            case "/api/archive-read":
                return readArchived(args.id);
            case "/api/archive-restore":
                return restoreArchived(args.id, owner);
        }
        throw new Error(serviceArchiveIssue.incomplete);
    }

    function cardHostOnline(id: string) {
        try {
            return desktop.connected(cardThread(id).hostId);
        } catch {
            return false;
        }
    }

    function publicArchiveItem({ taskCheck: _diagnostic, ...item }: ArchiveItem) {
        return item;
    }

    function visibleArchiveBatch(batch: ArchiveBatch) {
        const items = batch.items.filter(({ id }) => cardHostOnline(id)).map(publicArchiveItem);
        return items.length ? { ...batch, items } : undefined;
    }

    function visibleArchiveBatches() {
        return archive.batches().flatMap((batch) => visibleArchiveBatch(batch) ?? []);
    }

    async function checkVisibleArchiveBatch(id: string) {
        desktop.knownHosts();
        const batch = visibleArchiveBatch(await archive.check(id));
        if (!batch) throw new Error(serviceArchiveIssue.offline);
        return { batch };
    }

    async function prepareArchive(args: ArchiveTarget) {
        try {
            const checking = rechecking.get(args.id);
            if (checking) await checking;
            const { card, connection } = target(args.id);
            const owner = requiredContext();
            const sectionVersion = nativeSectionVersion(
                card.id,
                args.sectionVersion ?? null,
                connection,
            );
            if (card.archivePending || card.archiveRestorePending)
                throw new Error(serviceArchiveIssue.busy);
            if (!card.canArchive)
                throw new Error(card.archiveReason ?? serviceHistoryIssue.readOnly);
            return { card, connection, owner, sectionVersion };
        } catch (error) {
            throw new ArchivePreconditionError(errorText(error));
        }
    }

    async function submitArchive(
        args: ArchiveTarget,
        attemptId: string,
        interactive: boolean,
        boardRoute?: string,
    ) {
        const previous = archive.batches().find(({ id }) => id === attemptId);
        if (previous?.single && previous.items[0]?.id === args.id) {
            if (!cardHostOnline(args.id)) throw new Error(serviceArchiveIssue.offline);
            return previous.items[0];
        }
        const { card, connection, owner, sectionVersion } = await prepareArchive(args);
        requireAccountVisit(owner);
        let releaseRoute: (() => void) | undefined;
        let approved: ArchiveImpact | undefined;
        try {
            return await archive.single(
                { ...args, sectionVersion, state: card.state, title: card.title },
                {
                    verify: async (item) => {
                        approved = await verifyArchiveEligibility(
                            item,
                            connection,
                            owner,
                            interactive,
                        );
                    },
                    rejectExpired: (rejection) => rejectExpiredArchive(owner, rejection),
                    write: (item) =>
                        archiveThread(item, connection, owner, approved, (target) => {
                            if (boardRoute !== undefined)
                                releaseRoute = ports.preserveBoardOnArchive?.(boardRoute, target);
                        }),
                },
                attemptId,
            );
        } finally {
            releaseRoute?.();
            publishSnapshot();
        }
    }

    function archiveMoveIntent(id: string, move: ArchiveMove) {
        return ledger.replace((old) => ({
            ...old,
            archiveMoves: { ...old.archiveMoves, [id]: move },
        }));
    }

    function archiveMoveDecision(context: SidebarContext, hostId: HostId, thread: Thread) {
        const id = encodeCardId(hostId, thread.id);
        const state = lifecycleState(runtime.records[id] ?? emptyRecord);
        return archiveMigrationDecision(
            context,
            hostId,
            thread,
            runtime.ledger.archiveMoves?.[id],
            canWrite(runtime.settings, thread.id) &&
                Boolean(runtime.hosts.get(hostId)?.tasks) &&
                (!state || state === "review"),
        );
    }

    async function confirmArchiveMove(
        context: SidebarContext,
        connection: HostConnection,
        thread: Thread,
        { from, to }: { from: LogicalSectionId; to: LogicalSectionId },
    ) {
        const { after, fresh, confirmed } = await moveAndRead(
            context,
            connection,
            thread,
            from,
            to,
            "board-archive-section-move",
        );
        if (!confirmed) throw new Error(serviceArchiveIssue.section);
        return { after, version: placement(fresh, connection.hostId, after).version };
    }

    async function migrateArchiveCard(
        connection: HostConnection,
        thread: Thread,
        context: SidebarContext,
    ) {
        const { hostId } = connection;
        const id = encodeCardId(hostId, thread.id);
        const before = await desktop.read(connection, thread.id, false);
        const fresh = await freshContext(context);
        const decision = archiveMoveDecision(fresh, hostId, before);
        if (decision.action === "unchanged") return;
        if (decision.action === "conflict") throw new Error(decision.reason);
        const { attempt } = decision;
        let movedVersion: string | undefined;
        if (decision.action === "move") {
            if (placement(fresh, hostId, thread).version !== attempt.before)
                throw new Error(serviceArchiveIssue.moved);
            await archiveMoveIntent(id, attempt);
            const { after, version } = await confirmArchiveMove(fresh, connection, before, attempt);
            publishThread(hostId, after);
            movedVersion = version;
        }
        await saveMigratedArchiveState(fresh, id);
        const receipt =
            movedVersion === undefined
                ? { observed: placement(fresh, hostId, before).version }
                : { after: movedVersion };
        await archiveMoveIntent(id, { ...attempt, ...receipt });
    }

    async function saveMigratedArchiveState(context: SidebarContext, id: string) {
        const current = runtime.records[id];
        const state = lifecycleState(current ?? emptyRecord);
        if (state === "review") return;
        if (state) throw new Error(serviceArchiveIssue.reassigned);
        const previous = current ?? runtime.migrationRecords[id] ?? emptyRecord;
        const lifecycle = { kind: "migrate-archive" } as const;
        const placement = decideHostWrite(current ?? emptyRecord, lifecycle);
        await commitRecord(
            context,
            id,
            current?.version ?? 0,
            {
                ...placement,
                note: previous.note,
                inputVersion: previous.inputVersion,
                ...(previous.inputKey && { inputKey: previous.inputKey }),
                ...(previous.confirmedInputKey && {
                    confirmedInputKey: previous.confirmedInputKey,
                }),
            },
            { lifecycle },
        );
    }

    async function migrateArchiveHost(
        connection: HostConnection,
        host: HostSnapshot,
        context: SidebarContext,
    ) {
        if (!host.scanComplete) return;
        const failures: NonNullable<HostSnapshot["archiveMigrationFailures"]> = [];
        for (const threadId of host.currentActive) {
            if (!runtime.ledger.archiveMigrationEnabled) break;
            const thread = host.active.get(threadId);
            if (!thread) continue;
            const failure = await migrateEditableArchiveCard(connection, thread, context);
            if (failure) failures.push(failure);
        }
        if (failures.length) {
            host.archiveMigrationFailures = failures;
            host.archiveMigrationError = failures
                .map(({ label, reason }) => `${label}：${reason}`)
                .join("\n");
        }
    }

    async function migrateEditableArchiveCard(
        connection: HostConnection,
        thread: Thread,
        context: SidebarContext,
    ) {
        const { hostId } = connection;
        const id = encodeCardId(hostId, thread.id);
        if (
            runtime.editing.has(id) ||
            archiveMoveDecision(context, hostId, thread).action === "unchanged"
        )
            return undefined;
        return withInFlight(runtime.editing, id, () =>
            migrateArchiveCard(connection, thread, context).catch((error: unknown) => ({
                label: thread.name ?? thread.id,
                reason: errorText(error),
            })),
        );
    }

    async function archiveMigrationHostPreview(hostId: HostId, context: SidebarContext) {
        try {
            const active = await activeArchiveDirectory(desktop.capture(hostId));
            const receipts = { pending: new Set<string>(), awaiting: new Set<string>() };
            for (const { id, status } of visibleArchiveBatches().flatMap(({ items }) => items)) {
                if (cardThread(id).hostId !== hostId) continue;
                if (status === "pending" || status === "awaiting") receipts[status].add(id);
            }
            const candidates = [...active.values()]
                .flatMap((thread) => {
                    const id = encodeCardId(hostId, thread.id);
                    const decision = archiveMoveDecision(context, hostId, thread);
                    if (decision.action === "unchanged") return [];
                    return [{ id, title: thread.name ?? thread.preview, ...decision }];
                })
                .sort((left, right) => left.id.localeCompare(right.id));
            return {
                hostId,
                available: true,
                candidates,
                pending: [...receipts.pending],
                unsubmitted: [...receipts.awaiting],
            };
        } catch (error) {
            return { hostId, available: false, error: errorText(error) };
        }
    }

    async function archiveMigrationPreview() {
        const context = await freshContext();
        const hosts = [
            ...new Set([
                ...desktop.knownHosts(),
                ...runtime.hosts.keys(),
                ...runtime.legacyCachedCards.map(({ hostId }) => hostId),
                ...[...runtime.taskCache.values()].map(({ hostId }) => hostId),
            ]),
        ]
            .filter((host) => supportsTaskWrites(host) && canonicalSessionHost(host) === host)
            .sort();
        const previews = await Promise.all(
            hosts.map((host) => archiveMigrationHostPreview(host, context)),
        );
        await freshContext(context);
        const report = {
            accountScope: requiredScope(),
            enabled: runtime.ledger.archiveMigrationEnabled === true,
            hosts: previews.map((host) =>
                !host.available || desktop.connected(host.hostId)
                    ? host
                    : {
                          hostId: host.hostId,
                          available: false,
                          error: serviceHostIssue.offlineHost,
                      },
            ),
            completed: Object.entries(runtime.ledger.archiveMoves ?? {})
                .filter(([id]) => cardHostOnline(id))
                .sort(([left], [right]) => left.localeCompare(right)),
        };
        const consent = {
            ...report,
            hosts: report.hosts.map(({ error: _diagnostic, ...host }) => host),
        };
        return { ...report, token: await sha256Hex(JSON.stringify(consent)) };
    }

    async function rollbackArchiveMoves(context: SidebarContext) {
        const results = [];
        for (const [id, move] of Object.entries(runtime.ledger.archiveMoves ?? {})) {
            if (move.rolledBack || !move.after || !cardHostOnline(id)) continue;
            const { hostId, threadId } = cardThread(id);
            try {
                const connection = desktop.capture(hostId);
                const before = (await activeArchiveDirectory(connection)).get(threadId);
                const fresh = await freshContext(context);
                if (!before || !canRollbackArchiveMove(fresh, hostId, before, move))
                    throw new Error(serviceArchiveIssue.placement);
                const { after } = await confirmArchiveMove(fresh, connection, before, {
                    from: move.to as LogicalSectionId,
                    to: move.from as LogicalSectionId,
                });
                await archiveMoveIntent(id, { ...move, rolledBack: true });
                publishThread(hostId, after);
                results.push({ id, rolledBack: true });
            } catch (error) {
                results.push({ id, rolledBack: false, error: errorText(error) });
            }
        }
        await freshContext(context);
        publishSnapshot();
        return { results };
    }

    async function requestMigration(
        { kind, action }: MigrationRequest,
        input?: { confirm?: unknown },
    ) {
        if (action === "preview")
            return kind === "task" ? taskMigration() : archiveMigrationPreview();
        if (kind === "task") {
            const confirm = input?.confirm;
            if (typeof confirm !== "string") throw new Error(compatIssue.missing);
            return taskMigration(confirm);
        }
        const preview = await archiveMigrationPreview();
        if (preview.token !== input?.confirm) throw new Error(serviceArchiveIssue.migration);
        const enabled = action === "apply";
        await ledger.replace((old) => ({ ...old, archiveMigrationEnabled: enabled }));
        if (!enabled) {
            await runtime.refreshing;
            return rollbackArchiveMoves(requiredContext());
        }
        queueArchiveRead();
        return { enabled: true };
    }

    async function openConnectionSettings(body?: object) {
        if (body && Object.keys(body).length) throw new Error(serviceArchiveIssue.settings);
        const owner = await freshContext();
        await desktop.navigate({
            kind: "settings",
            accountId: owner.accountId,
            userId: owner.userId,
        });
        requireAccountVisit(owner);
        ports.closePage();
    }

    function migrationFields(record: CardRecord) {
        return {
            state:
                record.execution || record.decision
                    ? lifecycleState(record)
                    : (record.legacyPlacement ?? null),
            note: record.note,
            deferReason: record.deferred?.reason ?? null,
        };
    }

    type MigrationFields = ReturnType<typeof migrationFields>;

    function migrationAction(
        id: string,
        source: MigrationFields,
        destination: MigrationFields | undefined,
        needsReview: boolean,
    ) {
        if (!destination) return needsReview || archive.pendingItem(id) ? "review" : "import";
        const same = JSON.stringify(destination) === JSON.stringify(source);
        return same ? "unchanged" : "conflict";
    }

    function migrationPlacement(
        context: SidebarContext,
        thread: Thread,
        previous: CardRecord,
        position: Placement,
        archived: boolean,
    ) {
        const state = archived
            ? activePlacement(previous.legacyPlacement)
            : presentState(context, position, "four");
        const savedReason = archived
            ? previous.deferred?.reason
            : savedDeferReason(previous, position);
        const reason = state === "deferred" ? savedReason : null;
        const needsReview =
            (state === "deferred" && !reason) ||
            (!archived &&
                ((thread.section !== null && state === null) ||
                    Boolean(previous.deferred && !reason)));
        return { state, reason, needsReview };
    }

    function migrationCandidate(
        context: SidebarContext,
        hostId: HostId,
        thread: Thread,
        archived = false,
    ) {
        const id = encodeCardId(hostId, thread.id);
        const previous = runtime.migrationRecords[id] ?? emptyRecord;
        const position = placement(context, hostId, thread);
        const { state, reason, needsReview } = migrationPlacement(
            context,
            thread,
            previous,
            position,
            archived,
        );
        const { pendingPhaseKey: _phase, deferred: _deferred, ...old } = previous;
        const record: CardRecord = {
            ...old,
            version: 1,
            legacyPlacement: state,
            ...(reason ? { deferred: { reason, sectionVersion: position.version } } : {}),
        };
        const source = migrationFields({ ...previous, legacyPlacement: state });
        const existing = runtime.records[id];
        const destination = existing ? migrationFields(existing) : undefined;
        return {
            id,
            action: migrationAction(
                id,
                source,
                destination,
                needsReview || !canWrite(runtime.settings, thread.id),
            ),
            source,
            destination,
            section: thread.section,
            record,
            ...(archived && { archived: true as const }),
        };
    }

    function nativeArchiveOutcome(id: string) {
        const { hostId, threadId } = cardThread(id);
        const host = runtime.hosts.get(hostId);
        if (!host || !isLive(host) || host.archiveError) return "unknown";
        if (currentArchives(host)?.has(threadId)) return "archived";
        return host.currentActive.has(threadId) ? "active" : "unknown";
    }

    function oldArchiveEvidence() {
        return visibleArchiveBatches().map((batch) => ({
            ...batch,
            items: batch.items.map((item) => ({
                ...item,
                nativeOutcome: nativeArchiveOutcome(item.id),
            })),
        }));
    }

    function migrationCandidates(context: SidebarContext, hostId: HostId, host: HostSnapshot) {
        const active = [...host.active.values()]
            .filter((thread) => host.currentActive.has(thread.id))
            .map((thread) => migrationCandidate(context, hostId, thread));
        const archived = host.archiveStatus === "confirmed" ? [...host.archived.values()] : [];
        const history = archived
            .filter(
                ({ id }) =>
                    !host.currentActive.has(id) &&
                    Object.hasOwn(runtime.migrationRecords, encodeCardId(hostId, id)),
            )
            .map((thread) => migrationCandidate(context, hostId, thread, true));
        return [...active, ...history].sort((left, right) => left.id.localeCompare(right.id));
    }

    function migrationHosts(context: SidebarContext) {
        return [...runtime.hosts]
            .filter(([hostId]) => canonicalSessionHost(hostId) === hostId)
            .map(([hostId, host]) => {
                const online = desktop.connected(hostId);
                return {
                    hostId,
                    store: online ? (host.tasks?.store.id ?? null) : null,
                    available: Boolean(
                        isLive(host) && host.scanComplete && host.tasks && !host.taskError,
                    ),
                    candidates: online ? migrationCandidates(context, hostId, host) : [],
                };
            });
    }

    async function taskMigration(confirm?: unknown) {
        await refresh();
        if (runtime.settings.taskState !== "migration") throw new Error(serviceArchiveIssue.mode);
        const context = requiredContext();
        const account = accountKey(context);
        const { records } = await ports.load(account);
        await freshContext(context);
        runtime.migrationRecords = readLegacyTaskCandidates(records);
        const report = migrationHosts(context);
        const reviewed = new Set(
            report.flatMap(({ candidates }) => candidates.map(({ id }) => id)),
        );
        const preview = {
            accountScope: requiredScope(),
            hosts: report,
            unsupportedRemoteHosts: unsupportedRemoteHosts(),
            unresolved: Object.keys(records).filter((id) => !reviewed.has(id)).length,
            missingLegacyRecords: Object.keys(records)
                .filter((id) => !reviewed.has(id) && cardHostOnline(id))
                .sort(),
            oldArchiveBatches: oldArchiveEvidence(),
            columnSorts: currentColumnSorts(),
        };
        const token = await sha256Hex(JSON.stringify(preview));
        if (confirm === undefined) return { ...preview, token };
        if (confirm !== token) throw new Error(serviceArchiveIssue.migration);
        return applyMigration(context, report, token);
    }

    async function applyMigration(
        context: SidebarContext,
        report: ReturnType<typeof migrationHosts>,
        token: string,
    ) {
        const account = accountKey(context);
        const imported = [];
        const pending = [];
        const candidates = report
            .filter(({ available }) => available)
            .flatMap(({ candidates }) => candidates.filter(({ action }) => action === "import"));
        for (const item of candidates) {
            requireAccount(account);
            try {
                const { hostId, threadId } = cardThread(item.id);
                const source = desktop.capture(hostId);
                if (
                    item.archived &&
                    (await threadPresence(source, context, threadId)) !== "archived"
                )
                    throw new Error(serviceArchiveIssue.noLonger);
                const lifecycle = {
                    kind: "import",
                    placement: activePlacement(item.record.legacyPlacement),
                    ...(item.record.deferred && { defer: item.record.deferred }),
                } as const;
                await commitRecord(context, item.id, 0, item.record, { lifecycle, source });
                imported.push(item.id);
            } catch (error) {
                pending.push({ id: item.id, error: errorText(error) });
            }
        }
        return { token, imported, pending };
    }

    async function request(path: string, body?: object, account?: string): Promise<unknown> {
        signal?.throwIfAborted();
        if (account !== undefined) requireAccount(account);
        if (path.startsWith("/api/todo/")) throw new Error(serviceArchiveIssue.retired);
        const migration = migrationRequest(path);
        if (migration) return requestMigration(migration, body);
        if (path.startsWith("/api/archive")) return requestArchive(path, body);
        switch (path) {
            case "/api/projects":
            case "/api/projects/remove-preview":
            case "/api/projects/submit":
                return requestProjects(path, body, account);
            case "/api/sessions":
            case "/api/refresh":
                return refreshSnapshot(account, path === "/api/refresh");
            case "/api/reply-sort-scope":
                return setReplySortScope(body);
            case "/api/new":
                return create((body as DraftInput | undefined) ?? {});
            case "/api/connect":
                requireRequestedHost((body as DraftInput | undefined)?.hostId);
                await openConnectionSettings();
                return { ok: true };
            case "/api/ssh-setup":
                await openConnectionSettings(body);
                return { ok: true, opened: true };
            case "/api/plugin-update":
                return ports.updateStatus(body !== undefined);
            default:
                return requestSessionAction(path, body);
        }
    }

    function setReplySortScope(body?: object) {
        const { client, ids, accountScope } = (body ?? {}) as Record<string, unknown>;
        if (accountScope !== runtime.accountScope || typeof client !== "string" || !client)
            throw new Error(serviceHostIssue.boardAccount);
        const values: unknown = typeof ids === "string" ? JSON.parse(ids) : null;
        if (
            !Array.isArray(values) ||
            values.length > 20000 ||
            !values.every((id) => typeof id === "string")
        )
            throw new Error(serviceHostIssue.scope);
        if (runtime.settings.recentReplySort) runtime.replySort.scope(client, values);
        return { ok: true };
    }

    async function requestSessionAction(path: string, body?: object) {
        if (!body) throw new Error(unsupportedOperation);
        const input = body as DraftInput & { id?: string; revision?: unknown };
        switch (path) {
            case "/api/state":
                return updateSession(body as Edit);
            case "/api/column-sort":
                return sortColumn(body as SortPreference & { state: string });
            case "/api/new/reset":
                return resetDraft(input);
            case "/api/open":
                if (!input.id) break;
                await open(input.id);
                ports.closePage();
                return { ok: true };
            case "/api/preview-reply":
                if (input.id) return preview(input.id);
                break;
            case "/api/project/assign":
                if (input.confirmed && input.id && input.projectId)
                    return assign(input.id, input.projectId, input.revision);
                break;
        }
        throw new Error(unsupportedOperation);
    }

    async function refreshAfterCurrent(proofStage: string) {
        await runtime.refreshing?.catch(() => undefined);
        await refresh().catch(reportFailure(proofStage));
    }

    async function requestProjects(path: string, body?: object, account?: string) {
        if (!runtime.context) await refresh();
        if (account !== undefined) requireAccount(account);
        if (path === "/api/projects") return projectManagement.readCatalog();
        const input = body as Partial<ProjectSubmission> | undefined;
        if (
            path === "/api/projects/remove-preview" &&
            typeof input?.projectId === "string" &&
            typeof input.revision === "string"
        )
            return projectManagement.removalPreview(input.projectId, input.revision);
        if (path !== "/api/projects/submit") throw new Error(unsupportedOperation);
        const result = await projectManagement.submit(projectSubmission(input));
        if (result.state === "applied") await refreshAfterCurrent("board-project-refresh");
        if (account !== undefined) requireAccount(account);
        return result;
    }

    function retryFailedReads() {
        for (const read of runtime.historyReads.values()) {
            delete read.stable;
            delete read.gap;
            if (read.retry) read.retry.after = 0;
        }
        for (const { tasks } of runtime.hosts.values())
            for (const issue of tasks?.unverified.values() ?? []) issue.retryAt = 0;
    }

    async function refreshSnapshot(account?: string, retry = false) {
        if (retry) {
            await runtime.refreshing?.catch(() => undefined);
            if (account !== undefined) requireAccount(account);
            retryFailedReads();
        }
        if (retry || !runtime.context) await refresh();
        else await reconcile();
        if (account !== undefined) requireAccount(account);
        return snapshot();
    }

    async function desktopSnapshot() {
        signal?.throwIfAborted();
        if (!runtime.context) {
            void refresh().catch(reportFailure("board-discovery-failed"));
            await runtime.preparing;
        }
        await freshContext();
        return snapshot();
    }

    function queueArchiveRead() {
        void refreshAfterCurrent("board-archive-read-failed");
    }

    function sideChatConnectionChanged(hostId: HostId, connected: boolean) {
        if (!connected) {
            runtime.runtimeDirty.delete(hostId);
            if (!sideChats.disconnect(hostId)) publishSnapshot();
        } else if (runtime.context && !hostManagementError(hostId)) queueArchiveRead();
    }

    function opened({
        accountScope,
        hostId,
        threadId,
    }: {
        accountScope: string;
        hostId: HostId;
        threadId: ThreadId;
    }) {
        if (
            accountScope !== runtime.accountScope ||
            !currentHistoryRead(hostId, encodeCardId(hostId, threadId))?.gap
        )
            return;
        notice(hostId, threadId);
        void reconcile().catch(reportFailure("board-open-history-failed"));
    }

    function emptySendTarget(route: HostId, thread: Thread) {
        const id = encodeCardId(route, thread.id);
        const read = currentHistoryRead(route, id);
        return (
            read?.turnId === null &&
            !pendingHostRead(read) &&
            !read.gap &&
            !hasTurnHistory(runtime.records[id] ?? emptyRecord, read) &&
            !runtime.taskCache.get(id)?.archiveTurnId &&
            (thread.status.type === "notLoaded" || thread.status.type === "idle")
        );
    }

    function directoryChanged(host: HostId) {
        if (hostManagementError(host)) return;
        catalogGeneration++;
        lastCatalog = 0;
    }

    return {
        refresh,
        reconcile,
        sideChatConnectionChanged,
        sideIndicatorChanged,
        directoryChanged,
        replyNotice,
        opened,
        notice,
        taskChanged,
        subscribe(listener: (value: ReturnType<typeof snapshot>) => void) {
            signal?.throwIfAborted();
            let previous: string | undefined;
            let lastReview = reviewRevision;
            const update = () => {
                if (!runtime.context && previous === undefined) return;
                const next = snapshot();
                const key = JSON.stringify(next, (name, value) =>
                    ["lastScanAt", "lastSuccessAt", "taskStateConfirmedAt", "capturedAt"].includes(
                        name,
                    )
                        ? undefined
                        : value,
                );
                if (key === previous && lastReview === reviewRevision) return;
                previous = key;
                lastReview = reviewRevision;
                listener(next);
            };
            runtime.listeners.add(update);
            update();
            return () => runtime.listeners.delete(update);
        },
        snapshot,
        desktopSnapshot,
        titleTarget,
        stopReceipt(connection: HostConnection, threadId: ThreadId, turn: string) {
            const id = encodeCardId(connection.hostId, threadId);
            const phase = currentHistoryRead(connection.hostId, id)?.phase;
            if (
                !runtime.context ||
                phase?.turnId !== turn ||
                !isCurrentConnection(desktop, connection)
            )
                return;
            stoppedTurns.set(id, { turn, epoch: connection.epoch, visit: activeVisit() });
            notice(connection.hostId, threadId);
        },
        nativeSendTarget(route: HostId, threadId: ThreadId) {
            const { context } = runtime;
            const host = runtime.hosts.get(route);
            const thread = host?.active.get(threadId);
            if (
                !context ||
                !thread ||
                !host?.currentActive.has(threadId) ||
                !mainReplyThread(thread)
            )
                return;
            const id = canonicalSessionHost(route, threadId);
            const card = buildCard(id, thread, context, isLive(host), false, route);
            if (!card.canOpen || card.readOnly || card.archivePending) return;
            if (recoveryReason(card) && !emptySendTarget(route, thread)) return;
            const phase = currentHistoryRead(route, encodeCardId(route, threadId))?.phase;
            const phaseKey = phase?.key;
            return {
                card,
                ...(phaseKey && { phaseKey }),
                ...(phase && !phase.terminal && { liveTurn: phase.turnId }),
                ...(phase?.termination === "interrupted" && { interruptedTurn: phase.turnId }),
            };
        },
        accountScope: () => (runtime.context ? (runtime.accountScope ?? undefined) : undefined),
        cloudAccount() {
            const { accountScope, context, settings } = runtime;
            if (!context || !accountScope || !settings.cloudSessionScopes?.includes(accountScope))
                return;
            const { accountId, userId } = context;
            return { accountScope, accountId, userId };
        },
        setCloudWorkspace(scope: string, enabled: boolean) {
            if (!runtime.context || runtime.accountScope !== scope) return false;
            const current = runtime.settings.cloudSessionScopes?.includes(scope) === true;
            if (current === enabled) return false;
            cloudSettingsRevision++;
            runtime.settings = withCloudWorkspace(runtime.settings, scope, enabled);
            publishSnapshot();
            return true;
        },
        watchCloudAccount(listener: () => void) {
            signal?.throwIfAborted();
            runtime.listeners.add(listener);
            listener();
            return () => runtime.listeners.delete(listener);
        },
        watchRecentArchive(listener: (scope: string | undefined) => void) {
            const update = () => listener(recentArchiveScope());
            runtime.listeners.add(update);
            if (runtime.context) update();
            return () => runtime.listeners.delete(update);
        },
        async requestRecentArchive(
            path: string,
            body: object | undefined,
            scope: string,
            boardRoute?: string,
        ) {
            const context = requiredContext();
            let result: unknown;
            try {
                result = await requestArchive(path, body, scope, boardRoute, true);
            } catch (error) {
                if (
                    path !== "/api/archive-restore" ||
                    !(error instanceof Error && "restoreRefused" in error)
                )
                    throw error;
                result = { restored: false, message: error.message };
            }
            await freshContext(context);
            if (scope !== requiredScope()) throw new Error(serviceHostIssue.account);
            return result;
        },
        update: updateSession,
        request,
        archiveBesideBoard: (body: object | undefined, boardRoute: string) =>
            requestArchive("/api/archive", body, undefined, boardRoute, true),
        openBesideBoard: (
            id: string,
            dispatch?: (target: LocalConversationTarget) => Promise<void>,
        ) => open(id, true, undefined, dispatch),
        createBesideBoard: (
            body: object | undefined,
            show: DraftPresenter["show"],
            owner?: DraftPresenter["owner"],
        ) => create((body ?? {}) as DraftInput, { show, ...(owner && { owner }) }),
    };
}

function historyBudget(limit: number, deadline: number) {
    let remaining = limit;
    return () => {
        const timeout = Math.floor(deadline - performance.now());
        if (remaining <= 0 || timeout < 1) return undefined;
        remaining--;
        return timeout;
    };
}

function mainReplyThread(thread: Thread) {
    return !thread.attachedToThreadId && !thread.parentThreadId;
}
