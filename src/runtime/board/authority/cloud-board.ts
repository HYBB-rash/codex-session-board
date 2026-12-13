import { errorText } from "../../../error-text.js";
import { emptyRecord, phaseIsFromTurn } from "../../../extensions/activity.js";
import {
    type CloudActivity,
    type CloudTurnHint,
    cloudTime,
    type LoadedCloudActivity,
} from "../../../extensions/cloud-activity.js";
import {
    type CloudConversation,
    type CloudDirectory,
    type CloudHistoryWindow,
    type CloudProject,
    cloudProjectKey,
    cloudReplyTime,
    isCloudProjectId,
    retainCloudArchiveConfirmation,
    retainCloudReplyTime,
    sameCloudTime,
} from "../../../extensions/cloud-directory.js";
import { isCloudRateLimited } from "../../../extensions/cloud-rate-limit.js";
import {
    type ClientDirectory,
    waitingForClient,
} from "../../../extensions/desktop/cloud-client-data.js";
import type {
    CloudDraftTarget,
    SubmittedCloudDraft,
} from "../../../extensions/desktop/cloud-composer.js";
import {
    type CloudChange,
    type CloudWriteResult,
    cloudConversationRunning,
    cloudInterruptionPending,
    cloudMutationAccessError,
    cloudWriteRetryDelayMs,
    concurrentCloudWrite,
    confirmedCloudArchiveTurn,
    matchesCloudChange,
    readCloudArchiveTurn,
    sameCloudWriteTarget,
    writableCloudOrigin,
} from "../../../extensions/desktop/cloud-mutation.js";
import {
    type DesktopConnection,
    nativeRequestTimeoutMs,
} from "../../../extensions/desktop/connection.js";
import {
    accountKey,
    encodeCloudCardId as cardId,
    cloudThreadId,
    type DesktopAccount,
    isThreadId,
    cloudCardPrefix as prefix,
    type ThreadId,
} from "../../../extensions/desktop/identity.js";
import { cloudSessionLinkUrl } from "../../../extensions/desktop/session-link.js";
import {
    type CloudInterruption,
    type CloudLifecycleWrite,
    canDeferLifecycle,
    cloudEditEvidence,
    cloudInterruptionNeedsRecovery,
    cloudManagementState,
    decideCloudWrite,
    laterCloudTurn,
    lifecycleState,
    observeCloudRecord,
    resolvesCloudInterruption,
    wasCloudRunning,
} from "../../../extensions/lifecycle.js";
import { cachedCardPresence } from "../../../extensions/placement.js";
import { type CloudPriorityEdit, isPriority } from "../../../extensions/priority-types.js";
import type { CardRecord, CloudRecordWrite } from "../../../extensions/records.js";
import type { BoardService, RecoveringSession } from "../../../extensions/service.js";
import { readCloudIntent } from "../../../extensions/session-intent.js";
import type { ConversationOpenAttempt, ConversationTarget } from "../../../navigation/contract.js";
import { sameJsonValue } from "../../../object.js";
import type { BoardRequest, BoardSnapshot, CloudHistoryStatus } from "../../../ui/controller.js";
import { type BoardSession, cloudSourceLabels, type sessionRevision } from "../../../ui/session.js";
import { withTimeout } from "../../requests.js";
import {
    type CloudCatalogResume,
    cloudCatalogResumeExpiry,
    reconcileCloudCatalog,
    retainConfirmedCloudCatalog,
} from "../cloud-catalog.js";
import type { CloudCatalogRefresh } from "../cloud-catalog-refresh.js";
import type { CloudConfirmation } from "../cloud-confirmation.js";
import { cloudHeadIntervalMs, createCloudObservation } from "../cloud-observation.js";
import {
    type CloudReadCooldown,
    cloudReadRateLimitMessage,
    createCloudReadCooldown,
} from "../cloud-read-cooldown.js";
import type { CloudCatalogueSnapshot } from "./cloud-catalog-store.js";
import type { PendingCloudWrite } from "./cloud-write-journal.js";

type Owner = DesktopAccount & { accountScope: string };

function loadedTurnIsCurrent(activity: LoadedCloudActivity, before: CardRecord | undefined) {
    const previous = before?.execution?.turnId ?? before?.inputKey;
    if (!previous || previous === activity.turnId) return true;
    return laterCloudTurn(activity, previous, before?.execution?.at ?? before?.cloudPhaseAt ?? 0);
}

export interface CloudBoardPorts {
    owner(): Owner | undefined;
    publishGeneration?(generation?: string): void;
    published?(): void;
    pendingWrites?(scope: string): Promise<PendingCloudWrite[]>;
    protectArchive?(boardRoute: string, threadId: ThreadId): (() => void) | undefined;
    archiveResultTargets?(scope: string): ThreadId[];
    observeArchive?(scope: string, id: string, archived: boolean): void;
    readClientDirectory?(owner: DesktopAccount): Promise<ClientDirectory>;
    readDirectory?(scope: string, force: boolean): Promise<CloudCatalogRefresh>;
    readProjects?(owner: DesktopAccount): Promise<CloudProject[]>;
    readConfirmation?(scope: string, revision: number): Promise<CloudConfirmation | undefined>;
    readCatalogue?(scope: string): Promise<CloudCatalogueSnapshot | null>;
    load(scope: string): Promise<Record<string, CardRecord>>;
    save(update: CloudRecordWrite): Promise<void>;
}
type Snapshot = Pick<
    BoardSnapshot,
    "accountScope" | "states" | "sessions" | "archivedSessions" | "recoveringSessions"
>;
interface CatalogRead {
    result: Promise<void>;
    newerRows: Map<ThreadId, CloudConversation>;
}
type UnsettledWrite = { change: CloudChange; retryAt: number };
type ClientTurnRetry = { phaseKey: string; version: number; retryAt: number };
interface Visit {
    turnRetries: Map<ThreadId, ClientTurnRetry>;
    client?: { offline: boolean; checkedAt: number; unavailable: Set<ThreadId> };
    owner: Owner;
    since: number;
    generation: string;
    writing: Map<ThreadId, CloudChange>;
    unsettled: Map<ThreadId, UnsettledWrite>;
    revisions: Map<ThreadId, number>;
    deferredConfirmations: Map<ThreadId, CloudConfirmation>;
    submittedDrafts: Map<ThreadId, CloudConversation>;
    observation: ReturnType<typeof createCloudObservation>;
    recovering: Map<ThreadId, CloudInterruption>;
    cooldown: CloudReadCooldown;
    replyTargets: Set<ThreadId>;
    catalog?: CloudDirectory;
    cacheRead?: Promise<void>;
    cached?: CloudCatalogueSnapshot;
    replyTimes: Map<ThreadId, number | null>;
    catalogComplete?: true;
    recent?: CloudConversation[];
    initialHistory?: "pending" | { retryAt: number };
    activeNextOffset?: number | null;
    activePageRead?: Promise<void>;
    recentProjects?: CloudProject[];
    archivedHistory?: CloudHistoryWindow;
    archivedPageRead?: Promise<void>;
    catalogRead?: CatalogRead;
    deferredCatalog?: {
        resume: CloudCatalogResume;
        newerRows: Map<ThreadId, CloudConversation>;
        checkedAt: number;
        expiresAt: number;
    };
    retryCatalogue?: boolean;
    error?: string;
}

function forgetListedDrafts(active: Visit, rows: readonly CloudConversation[]) {
    for (const { id } of rows) active.submittedDrafts.delete(id);
}

function cloudSource(origin: CloudConversation["origin"]): keyof typeof cloudSourceLabels {
    if (origin === "tpp") return "work";
    return origin === null ? "chat" : "unknown";
}

function projectTitle(row: CloudConversation, change?: CloudChange) {
    return change?.kind === "rename"
        ? { title: change.title, confirmedCloudTitle: row.title }
        : { title: row.title };
}

function cloudWriteActions(
    row: CloudConversation,
    record: CardRecord,
    writes: boolean,
    pending?: CloudChange,
    retryable = false,
) {
    const canWrite = writes && !row.nativeReadOnly && writableCloudOrigin(row.origin);
    const archive = canWrite && (!pending || (retryable && pending.kind === "archive"));
    const canEditMetadata = canWrite && !row.archived;
    return {
        canArchive:
            archive && !row.archived && !cloudConversationRunning(row) && !wasCloudRunning(record),
        canRestore: archive && row.archived,
        canRename:
            !row.storedOnly &&
            canEditMetadata &&
            (!pending || (retryable && pending.kind === "rename")),
        canChangeCloudProject:
            canEditMetadata && (!pending || (retryable && pending.kind === "project")),
        ...(pending?.kind === "archive" && !retryable && { archivePending: true }),
        ...(canWrite && retryable && { cloudWriteRetry: true as const }),
    };
}

function unfinishedCloudRows(
    active: Visit,
    rows: CloudConversation[],
    records: Record<string, CardRecord>,
) {
    const scope = active.owner.accountScope;
    const unfinished = new Set(
        rows.flatMap(({ id, archived }) => {
            const record = records[cardId(scope, id)];
            return !archived && wasCloudRunning(record) ? [id] : [];
        }),
    );
    for (const id of active.recovering.keys()) unfinished.add(id);
    const conflicts = active.catalogComplete ? new Set(active.catalog?.conflicts) : undefined;
    if (conflicts?.size === 0) return unfinished;
    const known = new Set(rows.map(({ id }) => id));
    for (const [key, record] of Object.entries(records)) {
        if (!wasCloudRunning(record) || !record.inputKey) continue;
        const runningPhase = JSON.stringify([record.inputKey, "in_progress", []]);
        const hasDatedPhase =
            cloudTime(record.cloudPhaseAt) !== null &&
            phaseIsFromTurn(record.phaseKey, record.inputKey);
        if (record.phaseKey !== runningPhase && !hasDatedPhase) continue;
        const id = cloudThreadId(scope, key);
        if (id && !known.has(id) && (!conflicts || conflicts.has(id))) unfinished.add(id);
    }
    return unfinished;
}

function activeCloudActions(
    row: CloudConversation,
    generation: string,
    id: string,
    version: number,
    verified: boolean,
) {
    if (row.archived || !writableCloudOrigin(row.origin)) return {};
    const archiveTurn = verified && confirmedCloudArchiveTurn(row);
    return {
        ...(archiveTurn && { cloudArchiveTurn: archiveTurn }),
        sessionLink: { url: cloudSessionLinkUrl(row.id) },
        priorityRevision: { editScope: generation, recordKey: id, version },
    };
}

function historicalCloudRow(since: number, row: CloudConversation) {
    return (
        !row.archived &&
        writableCloudOrigin(row.origin) &&
        row.updatedAt !== null &&
        row.updatedAt < since &&
        !cloudConversationRunning(row)
    );
}

type CloudCardConfirmation = Pick<BoardSession, "id" | "sectionVersion">;

function cloudSectionVersion(generation: string, id: string, version?: number): string {
    return JSON.stringify(version === undefined ? [generation, id] : [generation, id, version]);
}

function requireCloudCardVisit(
    active: Visit,
    { id, sectionVersion }: CloudCardConfirmation,
    version?: number,
) {
    if (sectionVersion !== cloudSectionVersion(active.generation, id, version))
        throw new Error("云端会话操作确认已失效，请刷新后重试");
}

function clientActions(
    row: CloudConversation,
    client: Visit["client"],
    actions: ReturnType<typeof cloudWriteActions>,
    verified: boolean,
) {
    if (!client) return { ...actions, canOpen: true };
    return {
        ...actions,
        canChangeCloudProject: false,
        canRestore: actions.canRestore && !client.unavailable.has(row.id),
        canOpen:
            !row.archived || (row.transcriptLoaded === true && !client.unavailable.has(row.id)),
        canArchive: actions.canArchive && verified && Boolean(confirmedCloudArchiveTurn(row)),
    };
}

function currentExecution(row: CloudConversation, record: CardRecord) {
    const phase = row.activity?.phase;
    if (!phase || !record.execution || phase.terminal === cloudConversationRunning(row)) return;
    if (
        phase.key === record.execution.key &&
        phase.at === record.execution.at &&
        phase.turnId === record.execution.turnId
    )
        return phase;
    return;
}

function cloudPlacementView(
    row: CloudConversation,
    record: CardRecord,
    client: Visit["client"],
    historical: boolean,
) {
    const state = client ? cloudManagementState(record) : lifecycleState(record, historical);
    const phase = client ? currentExecution(row, record) : record.execution;
    const reason = client ? phase?.reason : (record.execution?.reason ?? record.reason);
    return {
        state,
        phase,
        reason,
        placement: {
            ...(client && {
                cloudManaged: true as const,
                ...(phase && { cloudExecution: phase.state }),
            }),
            canDefer: client
                ? !row.archived && writableCloudOrigin(row.origin)
                : canDeferLifecycle(cloudConversationRunning(row) ? "in_progress" : state),
        },
    };
}

function projectCard(
    { owner: { accountScope: scope }, generation, client }: Visit,
    row: CloudConversation,
    projects: readonly CloudProject[],
    states: Snapshot["states"],
    record = emptyRecord,
    pending: CloudChange | undefined = undefined,
    writes = false,
    retryable = false,
    historical = false,
): BoardSession {
    const id = cardId(scope, row.id);
    const project = projects.find(({ id }) => id === row.projectId);
    const recentReplyAt = cloudReplyTime(row);
    const { version, note, inputVersion, manual } = record;
    const { state, phase, reason, placement } = cloudPlacementView(row, record, client, historical);
    return {
        id,
        ...projectTitle(row, retryable ? undefined : pending),
        source: "cloud",
        cloudSource: cloudSource(row.origin),
        ...(project && { cloudProject: project.title }),
        projectId: row.projectId ? cloudProjectKey(row.projectId) : null,
        archived: row.archived,
        ...(row.archived &&
            row.archiveConfirmedAt !== undefined && {
                archiveConfirmedAt: row.archiveConfirmedAt,
            }),
        ...clientActions(
            row,
            client,
            cloudWriteActions(row, record, writes, pending, retryable),
            Boolean(phase),
        ),
        ...placement,
        lifecycleManaged: true,
        readOnly: row.archived || !writableCloudOrigin(row.origin),
        priority: record.priority ?? undefined,
        ...activeCloudActions(row, generation, id, version, !client || Boolean(phase)),
        threadId: row.id,
        accountScope: scope,
        updatedAt: row.updatedAt ?? 0,
        createdAt: row.createdAt,
        ...(recentReplyAt !== undefined && { recentReplyAt }),
        state: state && Object.hasOwn(states, state) ? state : null,
        note,
        deferReason: record.deferred?.reason ?? null,
        version,
        inputVersion,
        sectionVersion: cloudSectionVersion(generation, id, client ? version : undefined),
        manual: manual ?? false,
        ...(reason && { reason }),
    };
}

function recoveryReason(active: Visit, row: CloudConversation, record?: CardRecord) {
    if (active.client?.offline) return "客户端已离线";
    if (row.archived) return;
    if (!active.client && active.recovering.has(row.id)) return cloudInterruptionPending;
    if (!active.client) return;
    if (active.client.unavailable.has(row.id)) return "等待客户端重新确认会话信息";
    if (active.unsettled.has(row.id)) return "等待客户端确认上次操作";
    if (active.submittedDrafts.has(row.id)) return "等待客户端确认首发会话";
    if (
        !writableCloudOrigin(row.origin) ||
        (record?.cloudOrigin !== undefined && record.cloudOrigin !== row.origin)
    )
        return "等待核对会话来源";
    return undefined;
}

function projectSnapshot<T extends Snapshot>(
    base: T,
    active: Visit,
    records: Record<string, CardRecord>,
    writes: boolean,
    now: number,
) {
    const { catalog, owner } = active;
    const cloudLoading = !catalog && active.catalogRead !== undefined;
    const projects = visibleCloudProjects(active);
    const live = active.client?.offline ? [] : visibleCloudConversations(active);
    const recoveringSessions = [...(base.recoveringSessions ?? [])];
    function recovering(row: CloudConversation) {
        const id = cardId(owner.accountScope, row.id);
        const record = records[id] ?? emptyRecord;
        const reason = recoveryReason(active, row, record);
        if (!reason) return false;
        const confirmedAt = record.manual ? record.selectedAt : record.execution?.at;
        const retryAt = active.turnRetries.get(row.id)?.retryAt;
        const project = projects.find((project) => project.id === row.projectId);
        const summary: RecoveringSession = {
            id,
            threadId: row.id,
            title: row.title,
            hostLabel: cloudSourceLabels[cloudSource(row.origin)],
            cloudSource: cloudSource(row.origin),
            projectId: row.projectId ? cloudProjectKey(row.projectId) : null,
            ...(project && { cloudProject: project.title }),
            lastState: record.cloudChoice ?? lifecycleState(record),
            reason,
            ...(retryAt && retryAt > now && { retryAt: retryAt / 1000 }),
            ...(confirmedAt != null && { confirmedAt }),
        };
        recoveringSessions.push(summary);
        return true;
    }
    const project = (row: CloudConversation, writes: boolean, catalogued = false) => {
        const pending = active.unsettled.get(row.id);
        return projectCard(
            active,
            retainCloudReplyTime(row, active.replyTimes.get(row.id)),
            projects,
            base.states,
            records[cardId(owner.accountScope, row.id)],
            pending?.change,
            writes,
            Boolean(pending && now >= pending.retryAt),
            !active.client && catalogued && historicalCloudRow(active.since, row),
        );
    };
    const cloud = live.filter((row) => !recovering(row)).map((row) => project(row, writes, true));
    for (const row of active.submittedDrafts.values())
        if (!recovering(row)) cloud.push(project(row, false));
    const currentIds = new Set([...live.map(({ id }) => id), ...active.submittedDrafts.keys()]);
    for (const row of cachedOnlyConversations(active)) {
        if (currentIds.has(row.id) || recovering(row)) continue;
        const canVerify = writes && canVerifySavedCloudCard(active, row);
        cloud.push(projectCachedCard(project(row, canVerify), row, active, writes));
    }
    return {
        ...base,
        cloudLoading,
        ...(catalog?.cloudSync && !active.client?.offline && { cloudSync: catalog.cloudSync }),
        cloudArchiveStatus: historyStatus(active, active.archivedHistory?.nextOffset),
        cloudActiveStatus: historyStatus(active, active.activeNextOffset),
        cloudIssues: [...(catalog?.issues ?? []), active.error, active.observation.error()].filter(
            (error): error is string => Boolean(error),
        ),
        cloudProjects: projects,
        recoveringSessions,
        sessions: [...base.sessions, ...cloud.filter((row) => !row.archived)],
        archivedSessions: [
            ...(base.archivedSessions ?? []),
            ...cloud.filter((row) => row.archived),
        ],
    };
}

function historyStatus(active: Visit, nextOffset?: number | null): CloudHistoryStatus {
    if (active.catalogComplete && !active.catalog?.conflicts.length) return "complete";
    if (!active.catalogComplete && nextOffset != null) return "more";
    return active.catalogRead ? "loading" : "incomplete";
}

function visibleCloudConversations(active: Visit) {
    const live = active.catalog?.conversations ?? active.recent ?? [];
    const archived = active.archivedHistory?.rows;
    if (!archived?.length) return live;
    const ids = new Set(live.map(({ id }) => id));
    return [...live, ...archived.filter(({ id }) => !ids.has(id))];
}

function visibleCloudProjects(active: Visit) {
    const current = active.catalog?.projects ?? active.recentProjects ?? [];
    const saved =
        active.catalogComplete || active.recentProjects ? undefined : active.cached?.projects;
    if (!saved?.length) return current;
    const known = new Set(current.map(({ id }) => id));
    return [...current, ...saved.filter(({ id }) => !known.has(id))];
}

function previousCloudCatalogue(active: Visit) {
    return {
        conversations: visibleCloudConversations(active),
        projects: active.catalog?.projects ?? active.recentProjects ?? [],
    };
}

function projectCachedCard(
    card: BoardSession,
    row: CloudConversation,
    active: Visit,
    writes: boolean,
): BoardSession {
    const canEdit = writes && canVerifySavedCloudCard(active, row) && !row.archived;
    const checkedAt = active.cached?.checkedAt;
    if (!canEdit) delete card.priorityRevision;
    delete card.sessionLink;
    return {
        ...card,
        ...cachedCardPresence,
        readOnly: !canEdit,
        canArchive: card.canArchive === true && row.updatedAt !== null,
        canDefer: canEdit,
        canRename: false,
        canChangeCloudProject: false,
        ...(canEdit && { canVerifyCloudEdit: true as const }),
        ...(checkedAt && { checkedAt: checkedAt / 1000 }),
    };
}

function canVerifySavedCloudCard(active: Visit, row: CloudConversation) {
    return writableCloudOrigin(row.origin) && !active.cooldown.paused();
}

function canChangeSavedArchive(
    active: Visit,
    row: CloudConversation,
    change: Extract<CloudChange, { kind: "archive" }>,
) {
    if (row.archived === change.archived || !canVerifySavedCloudCard(active, row)) return false;
    return (
        !change.archived ||
        (!cloudConversationRunning(row) &&
            row.updatedAt !== null &&
            sameCloudTime(row.updatedAt, change.updatedAt))
    );
}

function cachedOnlyConversations(active: Visit) {
    const rows = active.cached?.conversations ?? [];
    if (!active.catalogComplete) return rows;
    const conflicts = new Set(active.catalog?.conflicts);
    return rows.filter(({ id }) => conflicts.has(id));
}

function restoreReplyTimes(active: Visit, rows: CloudConversation[]) {
    for (const row of rows) {
        const time = cloudReplyTime(row);
        if (time !== undefined && !active.replyTimes.has(row.id))
            active.replyTimes.set(row.id, time);
    }
}

type CloudEdit = Partial<ReturnType<typeof sessionRevision>> &
    ReturnType<typeof readCloudIntent> & {
        note?: string;
        deferReason?: string;
    };

function assertCloudRevision(edit: CloudEdit, card: BoardSession) {
    if (
        edit.version !== card.version ||
        edit.inputVersion !== card.inputVersion ||
        edit.sectionVersion !== card.sectionVersion
    )
        throw new Error("云端会话已更新，请刷新");
}

function editedNote(edit: CloudEdit, previous = emptyRecord): CardRecord {
    if (typeof edit.note !== "string" || edit.deferReason !== undefined)
        throw new Error("云端会话备注无效");
    return { ...previous, note: edit.note.trim(), version: previous.version + 1 };
}

function editedRecord(
    edit: CloudEdit,
    card: BoardSession,
    row: CloudConversation,
    now: number,
    before = emptyRecord,
) {
    if (edit.intent === "save-note") return { record: editedNote(edit, before) };
    const reason = edit.deferReason !== undefined ? { reason: edit.deferReason } : {};
    const choice =
        edit.intent === "set-cloud-state"
            ? edit.cloudState
            : edit.intent === "defer" && card.cloudManaged
              ? "deferred"
              : undefined;
    if (
        edit.intent === "resume-automatic" &&
        card.cloudManaged &&
        typeof cloudEditEvidence(before, row.activity, cloudConversationRunning(row)) !== "object"
    )
        throw new Error(waitingForClient);
    const lifecycle: CloudLifecycleWrite = choice
        ? { kind: "place", state: choice, at: now, ...reason }
        : {
              kind: "intent",
              intent: edit.intent === "defer" ? "defer" : "resume-automatic",
              activity: row.activity ?? null,
              running: cloudConversationRunning(row),
              at: now,
              ...reason,
          };
    const record = decideCloudWrite(before, card.id, lifecycle);
    if (edit.note !== undefined && typeof edit.note !== "string")
        throw new Error("云端会话备注无效");
    return {
        lifecycle,
        record: { ...record, note: edit.note?.trim() ?? before.note, version: before.version + 1 },
    };
}

export function createCloudBoard(
    desktop: DesktopConnection,
    ports: CloudBoardPorts,
    clock = Date.now,
) {
    let visit: Visit | undefined;
    const cooldowns = new Map<string, CloudReadCooldown>();
    const listeners = new Set<() => void>();
    function publish() {
        ports.published?.();
        for (const listener of listeners) listener();
    }

    function startVisit(owner: Owner): Visit {
        const since = clock() / 1000;
        const cooldown = cooldowns.get(owner.accountScope) ?? createCloudReadCooldown(clock);
        cooldowns.set(owner.accountScope, cooldown);
        const active: Visit = {
            owner,
            ...(ports.readClientDirectory && {
                client: { offline: false, checkedAt: 0, unavailable: new Set<ThreadId>() },
            }),
            since,
            cooldown,
            turnRetries: new Map(),
            generation: crypto.randomUUID(),
            writing: new Map(),
            unsettled: new Map(),
            revisions: new Map(),
            deferredConfirmations: new Map(),
            submittedDrafts: new Map(),
            recovering: new Map(),
            replyTargets: new Set(),
            replyTimes: new Map(),
            observation: createCloudObservation(
                {
                    history: (archived, offset, observe) =>
                        desktop.cloud(
                            { action: "history", archived, offset, ...(observe && { observe }) },
                            owner,
                        ),
                    read: (id) => readObservation(active, id),
                    current: () => assertVisit(active),
                    accept: (row) => acceptObservation(active, row, since),
                    loadedActivity: {
                        read: async (id, hint, waitForTerminal) =>
                            loadedObservationTarget(active, id)
                                ? desktop.cloud(
                                      {
                                          action: "loaded-activity",
                                          id,
                                          hint,
                                          ...(waitForTerminal && { waitForTerminal }),
                                      },
                                      owner,
                                  )
                                : null,
                        readSubmitted: async (id, draftId) =>
                            loadedObservationTarget(active, id)
                                ? desktop.cloud(
                                      { action: "submitted-activity", id, draftId },
                                      owner,
                                  )
                                : null,
                        accept: (id, activity, requireNewTurn) =>
                            acceptLoadedObservation(active, id, activity, since, requireNewTurn),
                    },
                    writeTargets: () => [
                        ...active.unsettled.keys(),
                        ...(ports.archiveResultTargets?.(owner.accountScope) ?? []),
                    ],
                    published: publish,
                },
                since,
                clock,
                cooldown,
            ),
        };
        return active;
    }
    const current = () => {
        const owner = ports.owner();
        if (
            owner?.accountScope !== visit?.owner.accountScope ||
            (owner && visit && accountKey(owner) !== accountKey(visit.owner))
        ) {
            visit = owner ? startVisit(owner) : undefined;
            ports.publishGeneration?.(visit?.generation);
        }
        return visit;
    };
    function assertVisit(expected: Visit) {
        if (current() !== expected) throw new Error("看板工作区已变更，请刷新");
    }

    function observedTurn(generation: string, target: DesktopAccount & { threadId: string }) {
        const active = current();
        const { threadId } = target;
        if (
            active?.generation === generation &&
            !active.client?.offline &&
            accountKey(active.owner) === accountKey(target) &&
            isThreadId(threadId)
        )
            return { active, threadId };
        return undefined;
    }

    async function confirmAccount(active: Visit) {
        const identity = await desktop.context();
        assertVisit(active);
        if (accountKey(identity) !== accountKey(active.owner))
            throw new Error("App 账号已变更，请刷新");
    }

    async function confirmDraftProject(active: Visit, projectId: string) {
        const matches = ({ id }: CloudProject) => id === projectId;
        const unavailable = "云端项目已不可用，请刷新后重新选择";
        if ((active.catalog?.projects ?? active.recentProjects)?.some(matches)) return;
        if (!visibleCloudProjects(active).some(matches)) throw new Error(unavailable);
        if (active.cooldown.paused()) throw new Error(cloudReadRateLimitMessage);
        try {
            const projects = await desktop.cloud({ action: "projects" }, active.owner);
            assertVisit(active);
            if (!projects.some(matches)) throw new Error(unavailable);
        } catch (error) {
            assertVisit(active);
            if (noteCatalogueLimit(active, error)) throw new Error(cloudReadRateLimitMessage);
            throw error;
        }
    }

    function noteCatalogueLimit(active: Visit, error: unknown) {
        if (!isCloudRateLimited(error)) return false;
        active.retryCatalogue = true;
        if (active.cooldown.pauseAfter(error)) publish();
        return true;
    }

    function clientRecord(active: Visit, row: CloudConversation, record: CardRecord) {
        if (!active.client) return record;
        if (!writableCloudOrigin(row.origin)) throw new Error(waitingForClient);
        return { ...record, cloudOrigin: row.origin };
    }

    function clientSelection(active: Visit, row: CloudConversation) {
        return { id: row.id, ...(active.client && { expectedOrigin: row.origin }) };
    }

    function previousSelection(active: Visit, id: ThreadId) {
        const row = observedConversation(active, id) ?? active.submittedDrafts.get(id);
        return row ? clientSelection(active, row) : { id };
    }

    function sameClientSession(row: CloudConversation, exact: CloudConversation) {
        return row.id === exact.id && row.origin === exact.origin;
    }

    function matchesClientRecord(row: CloudConversation, record?: CardRecord) {
        return record?.cloudOrigin === undefined || record.cloudOrigin === row.origin;
    }

    function requireClientRead(row: CloudConversation, exact: CloudConversation) {
        if (!sameClientSession(row, exact) || exact.archived !== row.archived)
            throw new Error("客户端会话身份或归档状态已变更");
    }

    function isolateClientOrigins(
        active: Visit,
        directory: ClientDirectory,
        saved: Record<string, CardRecord>,
    ) {
        const known = new Map(active.submittedDrafts);
        for (const row of visibleCloudConversations(active)) known.set(row.id, row);
        const conflicts = new Set(directory.conflicts);
        directory.conversations = directory.conversations.filter((row) => {
            const previous = known.get(row.id);
            const record = saved[cardId(active.owner.accountScope, row.id)];
            if ((!previous || sameClientSession(previous, row)) && matchesClientRecord(row, record))
                return true;
            conflicts.add(row.id);
            return false;
        });
        if (conflicts.size > directory.conflicts.length) {
            directory.issues.push("客户端会话来源与已确认身份冲突，等待重新核对");
            directory.conflicts = [...conflicts];
        }
    }

    async function confirmClientTurn(
        active: Visit,
        row: CloudConversation,
        available: () => boolean,
    ) {
        try {
            const exact = row.recordEvidence
                ? row
                : await desktop.cloud(
                      { action: "read", ...clientSelection(active, row), evidence: true },
                      active.owner,
                  );
            if (
                !available() ||
                !sameClientSession(row, exact) ||
                !sameJsonValue(exact.activity, row.activity) ||
                exact.archived
            )
                return false;
            return await recordObservation(active, exact, active.since, available);
        } catch {
            assertVisit(active);
            return false;
        }
    }

    function clientTurnCheck(
        phaseKey: string,
        record: CardRecord | undefined,
        previous: ClientTurnRetry | undefined,
        manual: boolean,
    ) {
        const version = record?.version ?? 0;
        const repeated = previous?.phaseKey === phaseKey && previous.version === version;
        if (!manual && repeated && previous.retryAt > clock())
            return { waiting: true, retry: previous };
        const retryAt = repeated ? clock() + cloudWriteRetryDelayMs : 0;
        return { waiting: false, retry: { phaseKey, version, retryAt } };
    }

    function observableClientRow(
        row: CloudConversation,
    ): row is CloudConversation & { activity: CloudActivity } {
        return !row.archived && Boolean(row.activity) && writableCloudOrigin(row.origin);
    }

    function pendingClientPhase(active: Visit, row: CloudConversation, record?: CardRecord) {
        if (active.client?.unavailable.has(row.id) || !observableClientRow(row)) return;
        if (!observationCanCommit(active, row.id, row.activity, record)) return;
        settleInterruption(active, row.id, row.activity, record);
        if (!row.activity.phase || !observeCloudRecord(record, row.activity, active.since)) return;
        return row.activity.phase.key;
    }

    async function recordClientTurns(
        active: Visit,
        rows: CloudConversation[],
        saved: Record<string, CardRecord>,
        newerRows: ReadonlyMap<ThreadId, CloudConversation>,
        manual: boolean,
    ) {
        const scope = active.owner.accountScope;
        const previous = active.turnRetries;
        active.turnRetries = new Map();
        for (const row of rows) {
            const available = () => current() === active && !newerRows.has(row.id);
            if (!available()) continue;
            const record = saved[cardId(scope, row.id)];
            const phase = pendingClientPhase(active, row, record);
            if (!phase) continue;
            const check = clientTurnCheck(phase, record, previous.get(row.id), manual);
            if (!check.waiting && (await confirmClientTurn(active, row, available))) continue;
            if (!available()) continue;
            active.turnRetries.set(row.id, check.retry);
            active.client?.unavailable.add(row.id);
        }
    }

    function retainMissing(directory: ClientDirectory, previous?: CloudDirectory) {
        const live = new Set(directory.conversations.map((row) => row.id));
        const unavailable = new Set([...directory.conflicts, ...(directory.unverified ?? [])]);
        for (const old of previous?.conversations ?? []) {
            if (live.has(old.id)) continue;
            if (old.archived) {
                if (old.archiveConfirmedAt !== undefined) {
                    const { transcriptLoaded: _loaded, ...summary } = old;
                    directory.conversations.push(summary);
                    unavailable.add(old.id);
                }
                continue;
            }
            unavailable.add(old.id);
            const { activity: _activity, ...summary } = old;
            directory.conversations.push(summary);
        }
        return unavailable;
    }

    function adoptClientRows(directory: ClientDirectory, previous?: CloudDirectory) {
        const prior = new Map(previous?.conversations.map((row) => [row.id, row]));
        return directory.conversations.map(({ recordEvidence: _proof, ...row }) => {
            const before = prior.get(row.id);
            return before && sameJsonValue(before, row) ? before : row;
        });
    }

    function disconnectClient(active: Visit) {
        const client = active.client;
        if (!client) return;
        client.offline = true;
        client.checkedAt = clock();
        client.unavailable.clear();
        const next = startVisit(active.owner);
        next.client = client;
        next.error = "客户端已离线";
        next.recovering = new Map(active.recovering);
        next.unsettled = new Map(active.unsettled);
        next.revisions = new Map(active.revisions);
        visit = next;
        ports.publishGeneration?.();
        publish();
    }

    function observeArchiveResults(
        active: Visit,
        directory: ClientDirectory,
        unavailable: Set<ThreadId>,
    ) {
        const scope = active.owner.accountScope;
        const targets = new Set(ports.archiveResultTargets?.(scope));
        if (targets.size)
            for (const row of directory.conversations) {
                if (targets.has(row.id) && !row.storedOnly && !unavailable.has(row.id))
                    ports.observeArchive?.(scope, cardId(scope, row.id), row.archived);
            }
    }

    async function acceptClientDirectory(
        active: Visit,
        directory: ClientDirectory,
        newerRows: ReadonlyMap<ThreadId, CloudConversation>,
        manual: boolean,
    ) {
        const client = active.client;
        if (!client || current() !== active) return;
        if (directory.coverage === "offline") {
            if (!client.offline) disconnectClient(active);
            return;
        }
        await reconcileWrites(active, directory, newerRows);
        assertVisit(active);
        const saved = await ports.load(active.owner.accountScope);
        assertVisit(active);
        for (const row of newerRows.values()) acceptRow(directory.conversations, row);
        isolateClientOrigins(active, directory, saved);
        client.unavailable = retainMissing(directory, active.catalog);
        forgetListedDrafts(active, directory.conversations);
        active.catalog = {
            ...directory,
            conversations: adoptClientRows(directory, active.catalog),
        };
        observeArchiveResults(active, directory, client.unavailable);
        delete active.error;
        if (client.offline) {
            client.offline = false;
            ports.publishGeneration?.(active.generation);
        }
        await recordClientTurns(active, directory.conversations, saved, newerRows, manual);
    }

    function refreshClient(active: Visit, manual = false) {
        if (active.catalogRead) return active.catalogRead.result;
        const read = ports.readClientDirectory;
        const client = active.client;
        if (!client || !read) return;
        const newerRows = new Map<ThreadId, CloudConversation>();
        const previous = active.catalog;
        for (const row of previous?.conversations ?? [])
            if (active.writing.has(row.id)) newerRows.set(row.id, row);
        const unavailable = client.unavailable;
        const retries = active.turnRetries;
        const before = active.error;
        const available = () => current() === active;
        const result = read(active.owner)
            .then((directory) => acceptClientDirectory(active, directory, newerRows, manual))
            .catch((error: unknown) => {
                if (!available()) return;
                active.error = errorText(error);
                client.unavailable = new Set(
                    visibleCloudConversations(active).map((row) => row.id),
                );
            })
            .finally(() => {
                delete active.catalogRead;
                if (!available()) return;
                client.checkedAt = clock();
                if (
                    before !== active.error ||
                    !sameJsonValue(previous, active.catalog) ||
                    !sameJsonValue([...retries], [...active.turnRetries]) ||
                    !sameJsonValue([...unavailable], [...client.unavailable])
                )
                    publish();
            });
        active.catalogRead = { result, newerRows };
        return result;
    }

    function readInitialHistory(active: Visit) {
        const read = active.initialHistory;
        if (
            active.catalog ||
            active.recent ||
            active.writing.size > 0 ||
            active.cooldown.paused() ||
            read === "pending"
        )
            return;
        if (read && clock() < read.retryAt) return;
        active.initialHistory = "pending";
        void desktop.cloud({ action: "history", archived: false, offset: 0 }, active.owner).then(
            (page) => {
                delete active.initialHistory;
                publishRecent(active, page);
            },
            (error: unknown) => {
                active.initialHistory = { retryAt: clock() + cloudHeadIntervalMs };
                if (current() === active) noteCatalogueLimit(active, error);
            },
        );
    }

    function restoreCatalogue(active: Visit) {
        if (active.cacheRead || !ports.readCatalogue) return;
        active.cacheRead = ports
            .readCatalogue(active.owner.accountScope)
            .then((cached) => {
                if (!cached || current() !== active) return;
                restoreReplyTimes(active, cached.conversations);
                if (!active.catalogComplete || active.catalog?.conflicts.length) {
                    active.cached = cached;
                    forgetListedDrafts(active, cached.conversations);
                }
                publish();
            })
            .catch(() => {});
    }

    function refresh(expected: Visit, force: boolean) {
        if (expected.catalogRead) return expected.catalogRead.result;
        if (expected.cooldown.paused()) {
            expected.retryCatalogue = true;
            return;
        }
        if (expected.writing.size > 0) return;
        delete expected.retryCatalogue;
        const deferred =
            expected.deferredCatalog && clock() <= expected.deferredCatalog.expiresAt
                ? expected.deferredCatalog
                : undefined;
        delete expected.deferredCatalog;
        const checkedAt = deferred?.checkedAt ?? clock();
        const assertCurrent = () => assertVisit(expected);
        const newerRows = deferred?.newerRows ?? new Map<ThreadId, CloudConversation>();
        const pending = ports.readDirectory
            ? ports.readDirectory(expected.owner.accountScope, force)
            : reconcileCloudCatalog(
                  desktop,
                  expected.owner,
                  assertCurrent,
                  expected.cooldown,
                  deferred?.resume,
              ).then((catalog) => ({ catalog, checkedAt, pausedUntil: expected.cooldown.until() }));
        const result = pending
            .then(async ({ catalog, checkedAt, pausedUntil }) => {
                assertCurrent();
                expected.cooldown.pause(pausedUntil);
                await reconcileWrites(expected, catalog, newerRows);
                assertCurrent();
                if (expected.cooldown.paused()) expected.retryCatalogue = true;
                if (catalog.resume)
                    expected.deferredCatalog = {
                        resume: catalog.resume,
                        newerRows,
                        checkedAt,
                        expiresAt: cloudCatalogResumeExpiry(checkedAt, clock()),
                    };
                const next = retainConfirmedCloudCatalog(catalog, previousCloudCatalogue(expected));
                for (const row of newerRows.values()) acceptRow(next.conversations, row);
                forgetListedDrafts(expected, next.conversations);
                expected.catalog = next;
                delete expected.recent;
                delete expected.recentProjects;
                delete expected.error;
                if (!catalog.complete) return;
                delete expected.archivedHistory;
                delete expected.activeNextOffset;
                expected.catalogComplete = true;
                if (!next.conflicts.length) delete expected.cached;
            })
            .catch((error: unknown) => {
                if (current() === expected && !noteCatalogueLimit(expected, error))
                    expected.error = errorText(error);
            })
            .finally(() => {
                delete expected.catalogRead;
                if (current() === expected) publish();
            });
        expected.catalogRead = { result, newerRows };
        void publishInitialProjects(expected, result);
        return result;
    }

    async function publishInitialProjects(expected: Visit, scan: Promise<void>) {
        const read = ports.readProjects;
        if (!read) return;
        await expected.cacheRead;
        const waiting = () =>
            current() === expected && expected.catalogRead?.result === scan && !expected.catalog;
        if (
            !waiting() ||
            expected.cached?.checkedAt ||
            expected.recentProjects ||
            expected.cooldown.paused()
        )
            return;
        try {
            const projects = await read(expected.owner);
            if (!waiting()) return;
            expected.recentProjects = projects;
            publish();
        } catch (error) {
            if (waiting()) noteCatalogueLimit(expected, error);
        }
    }

    function publishRecent(expected: Visit, page: CloudHistoryWindow) {
        if (current() !== expected || expected.catalog) return;
        const rows = [...page.rows];
        for (const row of expected.recent ?? []) acceptRow(rows, row);
        forgetListedDrafts(expected, rows);
        expected.recent = rows;
        expected.activeNextOffset = page.nextOffset;
        expected.observation.seedHistoryHead(page);
        if (page.rows.length) publish();
    }

    function acceptRow(rows: CloudConversation[], row: CloudConversation) {
        const index = rows.findIndex((entry) => entry.id === row.id);
        if (index < 0) rows.push(row);
        else rows[index] = retainCloudReplyTime(row, cloudReplyTime(rows[index]));
    }

    function observedConversation(active: Visit, id: ThreadId) {
        return (
            (active.catalog?.conversations ?? active.recent)?.find((row) => row.id === id) ??
            active.archivedHistory?.rows.find((row) => row.id === id)
        );
    }

    function prepareObservation(active: Visit, id: ThreadId) {
        const find = () => observedConversation(active, id) ?? active.submittedDrafts.get(id);
        const previous = find();
        const available = () => !active.writing.has(id) && find() === previous;
        return { available, previous };
    }

    async function readObservation(active: Visit, id: ThreadId) {
        if (active.client) return;
        const { available } = prepareObservation(active, id);
        if (!available()) return;
        const row = await desktop.cloud(
            { action: "read", id, observe: true, evidence: true },
            active.owner,
        );
        assertVisit(active);
        return available() ? row : undefined;
    }

    async function acceptObservation(active: Visit, row: CloudConversation, since: number) {
        assertVisit(active);
        const { available, previous } = prepareObservation(active, row.id);
        if (!available()) return false;
        if (!previous?.archived) await recordObservation(active, row, since, available);
        assertVisit(active);
        if (!available()) return false;
        await reconcileObservedWrite(active, row, available);
        assertVisit(active);
        if (!available()) return false;
        acceptExactRow(active, row);
        const scope = active.owner.accountScope;
        ports.observeArchive?.(scope, cardId(scope, row.id), row.archived);
        return true;
    }

    function loadedObservationTarget(active: Visit, id: ThreadId) {
        const { previous, available } = prepareObservation(active, id);
        if (
            !previous ||
            active.client?.unavailable.has(id) ||
            previous.archived ||
            !writableCloudOrigin(previous.origin) ||
            active.unsettled.has(id) ||
            !available()
        )
            return undefined;
        return { previous, available: () => available() && !active.unsettled.has(id) };
    }

    async function acceptLoadedObservation(
        active: Visit,
        id: ThreadId,
        activity: LoadedCloudActivity,
        since: number,
        requireNewTurn?: true,
    ) {
        assertVisit(active);
        const { phase } = activity;
        const target = loadedObservationTarget(active, id);
        if (!target) return false;
        const { previous, available } = target;
        const previousReply = active.replyTimes.get(id) ?? cloudReplyTime(previous);
        const row = { ...previous, activity, recordEvidence: activity.recordEvidence };
        const accepted = await recordObservation(
            active,
            row,
            since,
            available,
            (before) =>
                (!requireNewTurn || before?.inputKey !== phase.turnId) &&
                loadedTurnIsCurrent(activity, before),
        );
        assertVisit(active);
        if (!accepted || !available()) return false;
        if (active.client) applyClientPhase(active, previous, activity);
        else applyLoadedPhase(active, previous, activity, previousReply);
        return true;
    }

    function applyClientPhase(
        active: Visit,
        row: CloudConversation,
        activity: LoadedCloudActivity,
    ) {
        const next = { ...row, running: !activity.phase.terminal, activity };
        if (active.submittedDrafts.has(row.id)) active.submittedDrafts.set(row.id, next);
        else acceptExactRow(active, next);
    }

    function applyLoadedPhase(
        active: Visit,
        row: CloudConversation,
        activity: LoadedCloudActivity,
        previousReply: number | null | undefined,
    ) {
        const rows = active.submittedDrafts.has(row.id)
            ? undefined
            : (active.catalog?.conversations ?? active.recent);
        if (!activity.phase.terminal) {
            if (rows && !row.running) acceptRow(rows, { ...row, running: true });
            return;
        }
        const replyAt =
            activity.replyAt === null
                ? (previousReply ?? null)
                : Math.max(previousReply ?? activity.replyAt, activity.replyAt);
        active.replyTimes.set(row.id, replyAt);
        if (!rows) return;
        const { running: _running, ...finished } = row;
        acceptRow(rows, { ...finished, activity: { ...activity, replyAt } });
    }

    async function reconcileObservedWrite(
        active: Visit,
        row: CloudConversation,
        available: () => boolean,
    ) {
        const original = active.unsettled.get(row.id);
        if (!original) return;
        const saved = await ports.pendingWrites?.(active.owner.accountScope);
        assertVisit(active);
        if (!available()) return;
        const write = saved?.find(({ id }) => id === row.id);
        const current = write ? rememberWrite(active, write) : original;
        clearObservedWrite(active, row, current);
    }

    async function recordObservation(
        active: Visit,
        row: CloudConversation,
        since: number,
        available: () => boolean,
        accept?: (before: CardRecord | undefined) => boolean,
    ) {
        if (!observableClientRow(row)) return false;
        const account = active.owner.accountScope;
        const id = cardId(account, row.id);
        const before = (await ports.load(account))[id];
        assertVisit(active);
        if (!available() || !matchesClientRecord(row, before) || accept?.(before) === false)
            return false;
        if (!observationCanCommit(active, row.id, row.activity, before)) return false;
        const observedSince = row.recordEvidence?.since ?? since;
        const next = observeCloudRecord(before, row.activity, observedSince);
        if (next)
            await ports.save({
                account,
                id,
                expected: before?.version ?? 0,
                record: clientRecord(active, row, next),
                lifecycle: { kind: "observe", activity: row.activity, since: observedSince },
                evidence: row.recordEvidence?.id,
            });
        assertVisit(active);
        if (!available()) return false;
        settleInterruption(active, row.id, row.activity, next ?? before);
        return true;
    }

    function settleInterruption(
        active: Visit,
        id: ThreadId,
        activity: CloudActivity,
        record: CardRecord | undefined,
    ) {
        const pending = active.recovering.get(id);
        const { phase } = activity;
        if (
            pending &&
            phase &&
            phase.key === record?.execution?.key &&
            resolvesCloudInterruption(pending, activity)
        )
            active.recovering.delete(id);
    }

    function observationCanCommit(
        active: Visit,
        id: ThreadId,
        activity: CloudActivity,
        before: CardRecord | undefined,
    ) {
        const pending = active.recovering.get(id);
        const { turnId, unattributedInterruptionAt: at } = activity;
        if (at === undefined) return !pending || resolvesCloudInterruption(pending, activity);
        if (turnId === null || (pending?.at != null && (at === null || at < pending.at)))
            return false;
        if (cloudInterruptionNeedsRecovery(before, activity, active.since))
            active.recovering.set(id, { turnId, at });
        return false;
    }

    async function reconcileWrites(
        expected: Visit,
        catalog: CloudDirectory,
        newerRows: ReadonlyMap<ThreadId, CloudConversation>,
    ) {
        const saved = await ports.pendingWrites?.(expected.owner.accountScope);
        assertVisit(expected);
        saved?.forEach((write) => {
            if (!newerRows.has(write.id)) rememberWrite(expected, write);
        });
        for (const [id, change] of expected.unsettled) {
            if (expected.cooldown.paused()) return;
            if (newerRows.has(id)) continue;
            try {
                const row = await desktop.cloud(
                    { action: "read", ...previousSelection(expected, id) },
                    expected.owner,
                );
                assertVisit(expected);
                if (newerRows.has(id)) continue;
                acceptRow(catalog.conversations, row);
                clearObservedWrite(expected, row, change);
                const scope = expected.owner.accountScope;
                ports.observeArchive?.(scope, cardId(scope, id), row.archived);
            } catch (error) {
                assertVisit(expected);
                noteCatalogueLimit(expected, error);
            }
        }
    }

    function rememberWrite(active: Visit, write: PendingCloudWrite) {
        const pending = { change: write.change, retryAt: write.retryAt ?? 0 };
        active.unsettled.set(write.id, pending);
        return pending;
    }

    function clearObservedWrite(active: Visit, row: CloudConversation, pending: UnsettledWrite) {
        if (!matchesCloudChange(pending.change, row)) return;
        assertVisit(active);
        if (active.unsettled.get(row.id) === pending) active.unsettled.delete(row.id);
    }

    function target(id: string, allowCached = false) {
        const active = current();
        if (!active) throw new Error("当前工作区没有此云端会话");
        const matches = (item: CloudConversation) =>
            cardId(active.owner.accountScope, item.id) === id;
        const live =
            visibleCloudConversations(active).find(matches) ??
            [...active.submittedDrafts.values()].find(matches);
        const cached =
            !live && allowCached ? cachedOnlyConversations(active).find(matches) : undefined;
        const row = live ?? cached;
        if (!row) throw new Error("当前工作区没有此云端会话");
        if (active.client?.unavailable.has(row.id)) throw new Error("等待客户端重新确认会话信息");
        const reason = recoveryReason(active, row);
        if (reason) throw new Error(reason);
        return { active, row, cached: cached !== undefined };
    }

    async function readAccessTarget(
        active: Visit,
        row: CloudConversation,
        cached: boolean,
        evidence?: true,
    ) {
        if (active.cooldown.paused()) throw new Error(cloudReadRateLimitMessage);
        let { available } = prepareObservation(active, row.id);
        const exact = await desktop
            .cloud(
                { action: "read", ...clientSelection(active, row), ...(evidence && { evidence }) },
                active.owner,
            )
            .catch((error: unknown) => {
                assertVisit(active);
                if (noteCatalogueLimit(active, error)) throw new Error(cloudReadRateLimitMessage);
                throw error;
            });
        assertVisit(active);
        if (active.client) requireClientRead(row, exact);
        if (!active.client && (await observeAccessInterruption(active, exact, available)))
            throw new Error(cloudInterruptionPending);
        const cachedTarget = cached && cachedOnlyConversations(active).includes(row);
        if (available() && (cachedTarget || (exact.archived && !row.archived))) {
            acceptExactRow(active, exact);
            available = prepareObservation(active, row.id).available;
            publish();
        }
        return { exact, available };
    }

    async function observeAccessInterruption(
        active: Visit,
        row: CloudConversation,
        available: () => boolean,
    ) {
        if (row.archived || row.activity?.unattributedInterruptionAt === undefined) return false;
        const wasRecovering = active.recovering.has(row.id);
        await recordObservation(active, row, active.since, available);
        const recovering = active.recovering.has(row.id);
        if (recovering && !wasRecovering) publish();
        return recovering;
    }

    function editableTarget(id: string) {
        const selected = target(id, true);
        const { active, row } = selected;
        if (selected.cached && !canVerifySavedCloudCard(active, row))
            throw new Error("当前无法编辑此云端会话，请刷新后重试");
        assertEditableRow(active, row);
        return selected;
    }

    function assertEditableRow(active: Visit, row: CloudConversation) {
        if (row.archived || !writableCloudOrigin(row.origin))
            throw new Error("当前无法编辑此云端会话，请刷新后重试");
        if (active.submittedDrafts.has(row.id))
            throw new Error("请等 App 同步新会话后再修改云端信息");
        requireArchiveSettled(active, row);
    }

    async function verifyEditableTarget(
        id: string,
        { active, row, cached }: ReturnType<typeof editableTarget>,
    ) {
        const { exact, available } = await readAccessTarget(active, row, cached, true);
        assertEditableRow(active, exact);
        function requireCurrent() {
            assertVisit(active);
            const { row } = target(id);
            assertEditableRow(active, row);
            if (!available()) throw new Error("云端会话在核对期间已变更，请刷新");
            return row;
        }
        requireCurrent();
        return { exact, requireCurrent };
    }

    async function conversationForOpen(active: Visit, row: CloudConversation, cached: boolean) {
        if (active.submittedDrafts.has(row.id)) return row;
        const { exact, available } = await readAccessTarget(active, row, cached);
        if (!available()) throw new Error("云端会话在核对期间已变更，请重试");
        return exact;
    }

    function requireOpenTarget(active: Visit, row: CloudConversation) {
        if (row.archived) throw new Error("请在已归档会话中查看，恢复后可继续对话。");
        requireArchiveSettled(active, row);
    }

    function requireArchiveSettled(active: Visit, row: CloudConversation) {
        const change = active.writing.get(row.id) ?? active.unsettled.get(row.id)?.change;
        if (change?.kind === "archive" && change.archived)
            throw new Error("云端会话归档待核对，请刷新后重试");
    }

    function blockingWrite(active: Visit, id: ThreadId, change: CloudChange) {
        const unsettled = active.unsettled.get(id);
        if (
            unsettled &&
            (clock() < unsettled.retryAt || !sameCloudWriteTarget(change, unsettled.change))
        )
            return unsettled.change;
        return active.writing.get(id);
    }

    function writeTarget(card: CloudCardConfirmation, change: CloudChange) {
        const archive = change.kind === "archive" ? change : undefined;
        const result = target(card.id, archive !== undefined);
        if (!result.active.client) requireCloudCardVisit(result.active, card);
        if (result.active.submittedDrafts.has(result.row.id))
            return { status: "rejected" as const, message: "请等 App 同步新会话后再修改云端信息" };
        if (result.cached && archive && !canChangeSavedArchive(result.active, result.row, archive))
            return {
                status: "rejected" as const,
                message: archive.archived
                    ? "当前无法归档此云端会话，请刷新后重试"
                    : "当前无法恢复此云端会话，请刷新后重试",
            };
        const message = cloudMutationAccessError(change, result.row);
        if (message) return { status: "rejected" as const, message };
        return result;
    }

    async function verifyNativeAction(
        active: Visit,
        card: CloudCardConfirmation,
        row: CloudConversation,
        change: CloudChange,
    ) {
        const record = (await ports.load(active.owner.accountScope))[card.id] ?? emptyRecord;
        assertVisit(active);
        requireCloudCardVisit(active, card, record.version);
        if (target(card.id).row !== row || !matchesClientRecord(row, record))
            throw new Error("会话已变更，请重新核对");
        if (
            change.kind === "archive" &&
            change.archived &&
            (!change.turn ||
                !currentExecution(row, record)?.terminal ||
                !sameJsonValue(confirmedCloudArchiveTurn(row), change.turn))
        )
            throw new Error("无法核对最新归档轮次");
    }

    async function changeConversation(
        card: CloudCardConfirmation,
        change: CloudChange,
        boardRoute: string,
    ): Promise<CloudWriteResult> {
        const selected = writeTarget(card, change);
        if ("status" in selected) return selected;
        const { active, row, cached } = selected;
        if (active.client) await verifyNativeAction(active, card, row, change);
        const blocking = blockingWrite(active, row.id, change);
        if (blocking) return concurrentCloudWrite(change, blocking);
        active.writing.set(row.id, change);
        if (!cached) (active.catalogRead ?? active.deferredCatalog)?.newerRows.set(row.id, row);
        try {
            const result = await dispatchConversationChange(active, row, boardRoute, change);
            assertVisit(active);
            await applyWriteResult(active, row.id, change, result);
            return result;
        } finally {
            finishConversationWrite(active, row.id);
        }
    }

    function finishConversationWrite(active: Visit, id: ThreadId) {
        active.writing.delete(id);
        const deferred = active.deferredConfirmations.get(id);
        active.deferredConfirmations.delete(id);
        if (deferred && current() === active) applyPeerConfirmation(active, deferred);
    }

    function markUnsettled(active: Visit, id: ThreadId, change: CloudChange) {
        active.unsettled.set(id, { change, retryAt: clock() + cloudWriteRetryDelayMs });
    }

    async function applyWriteResult(
        active: Visit,
        id: ThreadId,
        change: CloudChange,
        result: CloudWriteResult,
    ) {
        if (result.status === "pending") {
            markUnsettled(active, id, change);
            return;
        }
        active.unsettled.delete(id);
        if (result.status === "confirmed") acceptConfirmation(active, result);
        else if (result.row) {
            acceptExactRow(active, result.row);
            const row = observedConversation(active, id);
            if (row)
                await observeAccessInterruption(
                    active,
                    row,
                    () => observedConversation(active, id) === row,
                );
        }
    }

    function acceptConfirmation(
        active: Visit,
        { row, revision }: { row: CloudConversation; revision?: number },
    ) {
        if (revision !== undefined) {
            if ((active.revisions.get(row.id) ?? 0) >= revision) return false;
            active.revisions.set(row.id, revision);
        }
        acceptExactRow(active, row);
        return true;
    }

    function newestTimestamp(previous: number | null, current: number | null) {
        return (previous ?? 0) > (current ?? 0) ? previous : current;
    }

    function applyPeerConfirmation(active: Visit, { row, revision }: CloudConfirmation) {
        const previous = observedConversation(active, row.id);
        if (active.client && (!previous || !sameClientSession(previous, row))) return;
        const next = previous
            ? {
                  ...previous,
                  title: row.title,
                  archived: row.archived,
                  archiveConfirmedAt: row.archiveConfirmedAt,
                  projectId: row.projectId,
                  updatedAt: newestTimestamp(previous.updatedAt, row.updatedAt),
              }
            : row;
        if (!acceptConfirmation(active, { row: next, revision })) return;
        const pending = active.unsettled.get(row.id);
        if (pending && matchesCloudChange(pending.change, row)) active.unsettled.delete(row.id);
        const scope = active.owner.accountScope;
        ports.observeArchive?.(scope, cardId(scope, row.id), row.archived);
        publish();
    }

    function acceptExactRow(active: Visit, row: CloudConversation) {
        active.submittedDrafts.delete(row.id);
        const replyAt = cloudReplyTime(row);
        if (replyAt !== undefined) active.replyTimes.set(row.id, replyAt);
        if (active.catalog) acceptRow(active.catalog.conversations, row);
        else {
            active.recent ??= [];
            acceptRow(active.recent, row);
        }
        (active.catalogRead ?? active.deferredCatalog)?.newerRows.set(row.id, row);
    }

    function observe(active: Visit, records: Record<string, CardRecord>) {
        if (active.writing.size > 0) return active.observation.runSubmissions();
        const rows = visibleCloudConversations(active);
        const liveIds = new Set(rows.map(({ id }) => id));
        const cached = cachedOnlyConversations(active).filter(({ id }) => !liveIds.has(id));
        const unfinished = unfinishedCloudRows(
            active,
            [...rows, ...cached, ...active.submittedDrafts.values()],
            records,
        );
        const awaitingFirstPage = !active.catalog && !active.recent;
        if (awaitingFirstPage && !unfinished.size && !active.unsettled.size)
            return active.observation.runSubmissions();
        const scan = active.catalog && !active.catalogRead ? "full" : "recent";
        const sorting = new Set(
            [...active.replyTargets].filter((id) => !active.replyTimes.has(id)),
        );
        return active.observation.run(
            rows,
            sorting,
            unfinished,
            awaitingFirstPage ? "details" : scan,
        );
    }

    async function dispatchConversationChange(
        active: Visit,
        row: CloudConversation,
        boardRoute: string,
        change: CloudChange,
    ) {
        const releaseRoute =
            change.kind === "archive" && change.archived
                ? ports.protectArchive?.(boardRoute, row.id)
                : undefined;
        try {
            return await desktop.cloud(
                {
                    action: "change",
                    ...clientSelection(active, row),
                    boardRoute,
                    generation: active.generation,
                    change,
                    retryPending: true,
                },
                active.owner,
            );
        } catch (error) {
            if (current() === active) markUnsettled(active, row.id, change);
            throw error;
        } finally {
            releaseRoute?.();
        }
    }

    function appendActiveHistory(active: Visit, page: CloudHistoryWindow) {
        const known = new Set(visibleCloudConversations(active).map(({ id }) => id));
        const rows = active.catalog?.conversations ?? active.recent ?? [];
        rows.push(...page.rows.filter(({ id }) => !known.has(id)));
        if (!active.catalog) active.recent = rows;
        active.activeNextOffset = page.nextOffset;
    }

    async function readHistoryPage(active: Visit, archived: boolean, offset: number) {
        if (active.cooldown.paused()) throw new Error(cloudReadRateLimitMessage);
        try {
            const page = await desktop.cloud({ action: "history", archived, offset }, active.owner);
            assertVisit(active);
            if (active.catalogComplete) return;
            forgetListedDrafts(active, page.rows);
            if (archived) {
                const rows = new Map(
                    (active.archivedHistory?.rows ?? []).map((row) => [row.id, row]),
                );
                for (const row of page.rows) rows.set(row.id, row);
                active.archivedHistory = { ...page, rows: [...rows.values()] };
            } else appendActiveHistory(active, page);
            publish();
        } catch (error) {
            assertVisit(active);
            if (noteCatalogueLimit(active, error)) throw new Error(cloudReadRateLimitMessage);
            throw error;
        }
    }

    function loadHistoryPage(
        scope: unknown,
        archived: boolean,
        cursor: (active: Visit) => number | null | undefined,
    ) {
        const active = current();
        if (!active || active.owner.accountScope !== scope || active.catalogComplete) return;
        if (active.client) return refreshClient(active);
        const key = archived ? "archivedPageRead" : "activePageRead";
        if (active[key]) return active[key];
        const offset = cursor(active);
        if (offset == null) return;
        active[key] = readHistoryPage(active, archived, offset).finally(() => {
            delete active[key];
        });
        return active[key];
    }

    function rememberSubmittedDraft(active: Visit, id: ThreadId, draft: CloudDraftTarget) {
        if (
            active.submittedDrafts.has(id) ||
            observedConversation(active, id) ||
            cachedOnlyConversations(active).some((row) => row.id === id)
        )
            return false;
        const at = clock() / 1000;
        active.submittedDrafts.set(id, {
            id,
            title: "新会话",
            projectId: draft.projectId,
            origin: draft.mode === "work" ? "tpp" : null,
            archived: false,
            createdAt: at,
            updatedAt: at,
        });
        return true;
    }

    const needsDirectory = (active: Visit) =>
        active.retryCatalogue || (!active.catalog && !active.error);

    async function clientSnapshot<T extends Snapshot>(
        active: Visit,
        client: NonNullable<Visit["client"]>,
        base: T,
        force: boolean,
        writes: boolean,
    ) {
        if (force) await refreshClient(active, true);
        else if (!client.checkedAt) void refreshClient(active);
        const live = current();
        if (client.offline && live?.client === client)
            return projectSnapshot(base, live, {}, writes, clock());
        assertVisit(active);
        const records = await ports.load(active.owner.accountScope);
        assertVisit(active);
        return projectSnapshot(base, active, records, writes, clock());
    }

    return {
        owns: (id: string) => id.startsWith(prefix),
        subscribe(listener: () => void) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
        generation() {
            const active = current();
            return active?.client?.offline ? undefined : active?.generation;
        },
        sync: () => {
            current();
        },
        async observeInBackground() {
            const active = current();
            if (!active) return;
            if (active.client) {
                await refreshClient(active);
                if (current() === active && !active.client.offline)
                    await active.observation.runSubmissions();
                return;
            }
            restoreCatalogue(active);
            readInitialHistory(active);
            const records = await ports.load(active.owner.accountScope);
            if (current() === active) await observe(active, records);
        },
        recordsChanged() {
            if (current()) publish();
        },
        async receiveConfirmation(revision: unknown) {
            const active = current();
            if (!active || typeof revision !== "number" || !Number.isSafeInteger(revision)) return;
            if (active.client?.offline) return;
            const event = await ports.readConfirmation?.(active.owner.accountScope, revision);
            if (
                current() !== active ||
                active.client?.offline ||
                !event ||
                event.revision !== revision
            )
                return;
            const { id } = event.row;
            if (active.writing.has(id)) {
                if ((active.deferredConfirmations.get(id)?.revision ?? 0) < revision)
                    active.deferredConfirmations.set(id, event);
            } else applyPeerConfirmation(active, event);
        },
        clientDisconnected() {
            const active = current();
            if (active?.client) disconnectClient(active);
        },
        invalidate: () => {
            visit = undefined;
            ports.publishGeneration?.();
        },
        followVisibleConversation(target?: { accountScope: string; threadId: ThreadId }) {
            const active = current();
            if (!active) return;
            if (active.client) return;
            if (target?.accountScope !== active.owner.accountScope) {
                active.observation.followVisibleConversation();
                return;
            }
            const id = target.threadId;
            const row = observedConversation(active, id);
            if (
                active.submittedDrafts.has(id) ||
                (row &&
                    (row.projectId !== null ||
                        row.historyHasNoGizmo ||
                        row.activity !== undefined ||
                        active.catalogComplete))
            ) {
                active.observation.followVisibleConversation();
                return;
            }
            active.observation.followVisibleConversation(id);
        },
        followSubmission(generation: string, id: ThreadId, draft?: SubmittedCloudDraft) {
            const active = current();
            if (active?.generation !== generation || active.client?.offline) return false;
            const added = draft && rememberSubmittedDraft(active, id, draft);
            return (
                active.observation.followSubmission(id, undefined, draft?.draftId) || added === true
            );
        },
        followTurn(
            generation: string,
            target: DesktopAccount & { threadId: string },
            hint: CloudTurnHint,
        ) {
            const observed = observedTurn(generation, target);
            return observed?.active.observation.followSubmission(observed.threadId, hint) ?? false;
        },
        async inspectCompletion(
            generation: string,
            target: DesktopAccount & { threadId: string },
            turnId: string,
            previouslyRunning?: true,
        ) {
            const observed = observedTurn(generation, target);
            await observed?.active.observation.inspectLoadedCompletion(
                observed.threadId,
                turnId,
                previouslyRunning,
            );
        },
        setReplyTargets(account: unknown, ids: string[]) {
            const visit = current();
            if (!visit || visit.owner.accountScope !== account) return;
            const targets = new Set<ThreadId>();
            for (const key of ids) {
                const id = cloudThreadId(visit.owner.accountScope, key);
                if (id) targets.add(id);
            }
            visit.replyTargets = targets;
        },
        async snapshot<T extends Snapshot>(base: T, force: boolean, writes = false) {
            const active = current();
            if (!active || active.owner.accountScope !== base.accountScope) return base;
            if (active.client) return clientSnapshot(active, active.client, base, force, writes);
            const scope = active.owner.accountScope;
            restoreCatalogue(active);
            readInitialHistory(active);
            const refreshWork =
                force || needsDirectory(active) ? refresh(active, force) : undefined;
            if (force) await refreshWork;
            assertVisit(active);
            const records =
                writes ||
                active.catalog ||
                active.recent ||
                active.cached ||
                active.archivedHistory ||
                active.submittedDrafts.size
                    ? await ports.load(scope)
                    : {};
            assertVisit(active);
            if (writes) void observe(active, records);
            return projectSnapshot(base, active, records, writes, clock());
        },
        archivedPage(scope: unknown, next = false) {
            return loadHistoryPage(scope, true, ({ archivedHistory }) =>
                next ? archivedHistory?.nextOffset : archivedHistory ? null : 0,
            );
        },
        async archivedEntry(scope: unknown, key: string) {
            const active = current();
            if (!active || active.owner.accountScope !== scope)
                throw new Error("看板工作区已变更，请刷新");
            const id = cloudThreadId(active.owner.accountScope, key);
            if (!id) throw new Error("当前工作区没有此云端会话");
            if (active.cooldown.paused()) throw new Error(cloudReadRateLimitMessage);
            const { available } = prepareObservation(active, id);
            if (!available()) return;
            const row = await desktop
                .cloud({ action: "read", ...previousSelection(active, id) }, active.owner)
                .catch((error) => {
                    assertVisit(active);
                    if (noteCatalogueLimit(active, error))
                        throw new Error(cloudReadRateLimitMessage);
                    throw error;
                });
            assertVisit(active);
            if (!available()) return;
            acceptExactRow(active, row);
            publish();
            return row.archived ? "archived" : "active";
        },
        async archiveTranscript(id: string) {
            const { active, row, cached } = target(id, true);
            if (!row.archived) throw new Error("当前云端会话不在归档历史中");
            if (active.cooldown.paused()) throw new Error(cloudReadRateLimitMessage);
            const { available } = prepareObservation(active, row.id);
            try {
                const result = await desktop.cloud(
                    { action: "archive-transcript", ...clientSelection(active, row) },
                    active.owner,
                );
                assertVisit(active);
                if (cached && available() && cachedOnlyConversations(active).includes(row)) {
                    acceptExactRow(
                        active,
                        retainCloudArchiveConfirmation(result.row, row.archiveConfirmedAt),
                    );
                    publish();
                }
                return result.transcript;
            } catch (error) {
                assertVisit(active);
                if (noteCatalogueLimit(active, error)) throw new Error(cloudReadRateLimitMessage);
                throw error;
            }
        },
        nextActivePage(scope: unknown) {
            return loadHistoryPage(scope, false, ({ activeNextOffset }) => activeNextOffset);
        },
        async projectTargets(card: CloudCardConfirmation) {
            const { active, row } = editableTarget(card.id);
            requireCloudCardVisit(active, card);
            const result = await desktop.cloud(
                { action: "project-targets", id: row.id },
                active.owner,
            );
            assertVisit(active);
            return result;
        },
        changeConversation,
        async openDraft(draft: CloudDraftTarget, pageId: string, boardRoute?: string) {
            const active = current();
            if (!active || active.client?.offline)
                throw new Error("当前工作区的云端会话未启用或已离线");
            if (draft.projectId) await confirmDraftProject(active, draft.projectId);
            assertVisit(active);
            await desktop.cloud(
                {
                    action: "new",
                    ...draft,
                    pageId,
                    generation: active.generation,
                    ...(boardRoute && { boardRoute }),
                },
                active.owner,
            );
            assertVisit(active);
        },
        async priority(id: string, input: Partial<CloudPriorityEdit>) {
            const selected = editableTarget(id);
            const { active } = selected;
            const account = active.owner.accountScope;
            if (input.accountScope !== account) throw new Error("当前没有可修改优先级的云端会话");
            if (
                input.kind !== "cloud" ||
                input.editScope !== active.generation ||
                input.recordKey !== id ||
                !isPriority(input.value)
            )
                throw new Error("云端优先级参数无效");
            const records = await ports.load(account);
            const previous = records[id] ?? { note: "", version: 0, inputVersion: 0 };
            const unchanged = (previous.priority ?? null) === input.value;
            if (!unchanged && previous.version !== input.version)
                throw new Error("卡片已更新，请刷新后重试");
            const verified = await verifyEditableTarget(id, selected);
            await confirmAccount(active);
            verified.requireCurrent();
            if (unchanged) return { ok: true };
            await ports.save({
                account,
                id,
                expected: previous.version,
                evidence: verified.exact.recordEvidence?.id,
                record: clientRecord(active, verified.exact, {
                    ...previous,
                    version: previous.version + 1,
                    priority: input.value,
                }),
            });
            assertVisit(active);
            return { ok: true };
        },
        async open(
            id: string,
            boardRoute?: string,
            attempt?: ConversationOpenAttempt,
        ): Promise<ConversationTarget> {
            const { active, row, cached } = target(id, true);
            const navigate = async (): Promise<ConversationTarget> => {
                requireOpenTarget(active, row);
                const latest = await conversationForOpen(active, row, cached);
                attempt?.signal.throwIfAborted();
                assertVisit(active);
                requireOpenTarget(active, latest);
                requireOpenTarget(active, target(id, true).row);
                const { projectId } = latest;
                await desktop.cloud(
                    {
                        action: "open",
                        ...clientSelection(active, row),
                        projectId,
                        ...(boardRoute && { boardRoute }),
                        ...(attempt && { openAttempt: attempt.id }),
                    },
                    active.owner,
                );
                assertVisit(active);
                const { accountId, userId } = active.owner;
                return { accountId, userId, threadId: row.id, projectId, cloud: true };
            };
            if (!attempt) return navigate();
            attempt.signal.throwIfAborted();
            return withTimeout(
                navigate(),
                nativeRequestTimeoutMs,
                "打开云端会话超时，请重试。",
                attempt.signal,
            );
        },
        async verifyEdit(id: string) {
            await verifyEditableTarget(id, editableTarget(id));
        },
        async edit(base: Snapshot, input: object, writes = false) {
            const edit = { ...input, ...readCloudIntent(input) } as CloudEdit;
            const { id } = edit;
            if (typeof id !== "string") throw new Error("当前没有可编辑的云端会话");
            const selected = editableTarget(id);
            const { active, row } = selected;
            const account = active.owner.accountScope;
            if (base.accountScope !== account) throw new Error("当前没有可编辑的云端会话");
            const records = await ports.load(account);
            const projects = visibleCloudProjects(active);
            const previous = projectCard(active, row, projects, base.states, records[id]);
            assertCloudRevision(edit, previous);
            const { exact, requireCurrent } = await verifyEditableTarget(id, selected);
            const { record, lifecycle } = editedRecord(
                edit,
                previous,
                exact,
                exact.recordEvidence?.at ?? clock() / 1000,
                records[id],
            );
            await confirmAccount(active);
            const current = requireCurrent();
            await ports.save({
                account,
                id,
                expected: previous.version,
                record: clientRecord(active, exact, record),
                ...(lifecycle && { lifecycle }),
                evidence: exact.recordEvidence?.id,
            });
            assertVisit(active);
            const saved = projectCard(
                active,
                retainCloudReplyTime(current, active.replyTimes.get(current.id)),
                visibleCloudProjects(active),
                base.states,
                record,
                undefined,
                writes,
                false,
                historicalCloudRow(active.since, current),
            );
            return { ok: true, session: saved };
        },
    };
}

export type CloudBoard = ReturnType<typeof createCloudBoard>;

function cloudCardConfirmation(id: string, body: object): CloudCardConfirmation {
    const { sectionVersion } = body as { sectionVersion?: unknown };
    if (typeof sectionVersion !== "string") throw new Error("云端会话操作确认已失效，请刷新后重试");
    return { id, sectionVersion };
}

async function requestArchive(
    cloud: CloudBoard,
    boardRoute: string,
    id: string,
    archived: boolean,
    body: object,
) {
    const { updatedAt, cloudArchiveTurn } = body as {
        updatedAt?: unknown;
        cloudArchiveTurn?: unknown;
    };
    if (archived && typeof updatedAt !== "number") throw new Error("请先刷新云端会话");
    const turn = readCloudArchiveTurn(cloudArchiveTurn);
    if (archived && cloudArchiveTurn !== undefined && !turn) throw new Error("云端归档轮次无效");
    const result = await cloud.changeConversation(
        cloudCardConfirmation(id, body),
        {
            kind: "archive",
            archived,
            updatedAt: typeof updatedAt === "number" ? updatedAt : 0,
            ...(archived && turn && { turn }),
        },
        boardRoute,
    );
    if (result.status === "confirmed")
        return archived ? { item: { id, status: "archived" } } : { restored: true };
    if (result.status === "pending")
        return archived ? { item: { status: "awaiting" } } : { pending: true };
    return archived
        ? { item: { id, status: "rejected", message: result.message } }
        : { restored: false, message: result.message };
}

function requestRename(cloud: CloudBoard, boardRoute: string, id: string, body: object) {
    const { title, previousTitle } = body as { title?: unknown; previousTitle?: unknown };
    if (typeof title !== "string" || typeof previousTitle !== "string")
        throw new Error("会话标题无效");
    return cloud.changeConversation(
        cloudCardConfirmation(id, body),
        { kind: "rename", title: title.trim(), previousTitle },
        boardRoute,
    );
}

function requestCloudProject(cloud: CloudBoard, boardRoute: string, id: string, body: object) {
    const { projectId, previousProjectId } = body as {
        projectId?: unknown;
        previousProjectId?: unknown;
    };
    if (
        (projectId !== null && !isCloudProjectId(projectId)) ||
        (previousProjectId !== null && !isCloudProjectId(previousProjectId))
    )
        throw new Error("云端会话的项目选择无效");
    return cloud.changeConversation(
        cloudCardConfirmation(id, body),
        { kind: "project", projectId, previousProjectId },
        boardRoute,
    );
}

function cloudRequest(
    cloud: CloudBoard,
    board: BoardService,
    boardRoute: string | undefined,
    id: string,
    path: string,
    body: object,
) {
    if (path === "/api/state") return cloud.edit(board.snapshot(), body, Boolean(boardRoute));
    if (path === "/api/priority") return cloud.priority(id, body);
    if (!boardRoute) throw new Error("请从桌面看板打开此云端操作");
    switch (path) {
        case "/api/cloud-archive-entry":
            return cloud.archivedEntry((body as { accountScope?: unknown }).accountScope, id);
        case "/api/archive-read":
            return cloud.archiveTranscript(id);
        case "/api/cloud-verify-edit":
            return cloud.verifyEdit(id);
        case "/api/cloud-rename":
            return requestRename(cloud, boardRoute, id, body);
        case "/api/cloud-project-targets":
            return cloud.projectTargets(cloudCardConfirmation(id, body));
        case "/api/cloud-project-move":
            return requestCloudProject(cloud, boardRoute, id, body);
        case "/api/archive":
        case "/api/archive-restore":
            return requestArchive(cloud, boardRoute, id, path === "/api/archive", body);
        default:
            throw new Error("此云端会话操作暂不可用");
    }
}

export function withCloudBoard(
    cloud: CloudBoard,
    board: BoardService,
    request: BoardRequest,
    boardRoute?: string,
): BoardRequest {
    async function snapshot(
        path: "/api/sessions" | "/api/refresh",
        body?: object,
        origin?: HTMLElement,
    ) {
        const force = path === "/api/refresh";
        if (force) await request(path, body, origin);
        const base = force ? board.snapshot() : await board.desktopSnapshot();
        const data = await cloud.snapshot(base, force, Boolean(boardRoute));
        return {
            ...data,
            ...(base.accountScope &&
                base.accountScope === board.accountScope() && {
                    cloudEnabled: Boolean(board.cloudAccount()),
                }),
        };
    }

    return async (path, body, origin) => {
        if (path === "/api/cloud-archive-page" && boardRoute) {
            const page = body as { accountScope?: unknown; next?: unknown } | undefined;
            return cloud.archivedPage(page?.accountScope, page?.next === true);
        }
        if (path === "/api/cloud-active-page" && boardRoute)
            return cloud.nextActivePage(
                (body as { accountScope?: unknown } | undefined)?.accountScope,
            );
        if (path === "/api/sessions" || path === "/api/refresh")
            return snapshot(path, body, origin);
        if (path === "/api/reply-sort-scope") return updateCloudReplyScope(cloud, request, body);
        const id = (body as { id?: unknown } | undefined)?.id;
        if (body && typeof id === "string" && cloud.owns(id))
            return cloudRequest(cloud, board, boardRoute, id, path, body);
        return request(path, body, origin);
    };
}

async function updateCloudReplyScope(cloud: CloudBoard, request: BoardRequest, body?: object) {
    const input = body as { ids?: unknown; accountScope?: unknown };
    const ids: unknown = typeof input?.ids === "string" ? JSON.parse(input.ids) : null;
    if (!Array.isArray(ids) || ids.length > 20000 || !ids.every((id) => typeof id === "string"))
        return request("/api/reply-sort-scope", body);
    const cloudIds = ids.filter(cloud.owns);
    const localIds = ids.filter((id) => !cloud.owns(id));
    const result = await request("/api/reply-sort-scope", {
        ...input,
        ids: JSON.stringify(localIds),
    });
    cloud.setReplyTargets(input.accountScope, cloudIds);
    return result;
}
