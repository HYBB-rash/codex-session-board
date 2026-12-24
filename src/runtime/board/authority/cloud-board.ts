import { errorText } from "../../../error-text.js";
import { emptyRecord } from "../../../extensions/activity.js";
import type {
    CloudActivity,
    CloudTurnHint,
    LoadedCloudActivity,
} from "../../../extensions/cloud-activity.js";
import { isCloudWait, isUndatedCloudCompletion } from "../../../extensions/cloud-activity.js";
import {
    type CloudConversation,
    type CloudDirectory,
    type CloudProject,
    cloudProjectKey,
    cloudReplyTime,
    retainCloudReplyTime,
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
    cloudArchiveSelection,
    cloudConversationRunning,
    cloudMutationAccessError,
    cloudWriteRetryDelayMs,
    concurrentCloudWrite,
    matchesCloudChange,
    nativeProjectOnly,
    readCloudArchiveTurn,
    type SidebarArchiveWrite,
    sameCloudWriteTarget,
    supportedCloudChange,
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
    cloudEditEvidence,
    cloudInterruptionNeedsRecovery,
    cloudManagementState,
    decideCloudWrite,
    laterCloudTurn,
    lifecycleState,
    observeCloudRecord,
    resolvesCloudInterruption,
    resumedCloudWait,
} from "../../../extensions/lifecycle.js";
import { type CloudPriorityEdit, isPriority } from "../../../extensions/priority-types.js";
import type { CardRecord, CloudRecordWrite } from "../../../extensions/records.js";
import type { BoardService, RecoveringSession } from "../../../extensions/service.js";
import { readCloudIntent } from "../../../extensions/session-intent.js";
import type { ConversationOpenAttempt, ConversationTarget } from "../../../navigation/contract.js";
import { sameJsonValue } from "../../../object.js";
import type { BoardRequest, BoardSnapshot, CloudHistoryStatus } from "../../../ui/controller.js";
import {
    type BoardSession,
    cloudSourceLabels,
    type SessionRows,
    type sessionRevision,
    withCloudRows,
} from "../../../ui/session.js";
import { withTimeout } from "../../requests.js";
import type { CloudConfirmation } from "../cloud-confirmation.js";
import { createCloudObservation } from "../cloud-observation.js";
import {
    type CloudReadCooldown,
    cloudReadRateLimitMessage,
    createCloudReadCooldown,
} from "../cloud-read-cooldown.js";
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
    observeArchive?(scope: string, id: string, archived: boolean, resolution?: "settled"): void;
    readClientDirectory(owner: DesktopAccount): Promise<ClientDirectory>;
    readConfirmation?(scope: string, revision: number): Promise<CloudConfirmation | undefined>;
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
    client: { offline: boolean; checkedAt: number; unavailable: Set<ThreadId> };
    owner: Owner;
    since: number;
    generation: string;
    writing: Map<ThreadId, CloudChange>;
    undoRequested: Set<ThreadId>;
    unsettled: Map<ThreadId, UnsettledWrite>;
    revisions: Map<ThreadId, number>;
    deferredConfirmations: Map<ThreadId, CloudConfirmation>;
    submittedDrafts: Map<ThreadId, CloudConversation>;
    observation: ReturnType<typeof createCloudObservation>;
    recovering: Map<ThreadId, CloudInterruption>;
    cooldown: CloudReadCooldown;
    catalog?: CloudDirectory;
    replyTimes: Map<ThreadId, number | null>;
    recent?: CloudConversation[];
    catalogRead?: CatalogRead;
    error?: string;
}

function needsReconciliation(active: Visit, now: number) {
    const elapsed = now - active.client.checkedAt;
    return (
        !active.catalog ||
        active.client.offline ||
        elapsed < 0 ||
        elapsed >= 30000 ||
        active.catalog.cloudSync?.state === "running" ||
        active.turnRetries.size > 0 ||
        active.catalog.conversations.some(
            (row) => row.checkingTurn || row.activity?.checkingReply,
        ) ||
        active.unsettled.size > 0 ||
        active.submittedDrafts.size > 0 ||
        Boolean(active.error)
    );
}

function forgetListedDrafts(active: Visit, rows: readonly CloudConversation[]) {
    for (const { id } of rows) active.submittedDrafts.delete(id);
}

function cloudSource(origin: CloudConversation["origin"]): keyof typeof cloudSourceLabels {
    return origin === "tpp" ? "work" : "unknown";
}

function projectTitle(row: CloudConversation, change?: CloudChange) {
    return change?.kind === "rename"
        ? { title: change.title, confirmedCloudTitle: row.title }
        : { title: row.title };
}

function cloudWriteActions(
    row: CloudConversation,
    writes: boolean,
    pending?: CloudChange,
    retryable = false,
) {
    const accessError = writes
        ? cloudMutationAccessError({ kind: "archive" }, row)
        : "当前入口不支持原生写入";
    const canWrite = !accessError;
    const archive = canWrite && !pending;
    return {
        archiveBlock: accessError ?? (!archive ? "等待客户端确认上次操作" : undefined),
        canRestore: archive && row.archived,
        canRename:
            writes &&
            !cloudMutationAccessError({ kind: "rename" }, row) &&
            (!pending || (retryable && pending.kind === "rename")),
        ...(pending?.kind === "archive" && {
            archivePending: true,
            archiveMessage: archiveRecovery,
        }),
        ...(canWrite &&
            retryable &&
            pending?.kind === "rename" && { cloudWriteRetry: true as const }),
    };
}

function activeCloudActions(
    row: CloudConversation,
    generation: string,
    id: string,
    version: number,
) {
    if (row.archived || !writableCloudOrigin(row.origin)) return {};
    return {
        cloudArchiveTurn: cloudArchiveSelection(row, version),
        sessionLink: { url: cloudSessionLinkUrl(row.id) },
        priorityRevision: { editScope: generation, recordKey: id, version },
    };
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
) {
    const { archiveBlock: archiveReason, ...available } = actions;
    return {
        ...available,
        canRestore: actions.canRestore && !client.unavailable.has(row.id),
        canOpen:
            !row.archived || (row.transcriptLoaded === true && !client.unavailable.has(row.id)),
        canArchive: !row.archived && !archiveReason,
        ...(!row.archived && archiveReason && { archiveReason }),
    };
}

function currentExecution(row: CloudConversation, record: CardRecord) {
    const phase = row.activity?.phase;
    if (
        record.cloudPhaseInvalidated ||
        (record.cloudHandoffTurn &&
            !isCloudWait(row.activity) &&
            !resumedCloudWait(record, row.activity) &&
            !(row.activity?.handoff && phase?.state === "in_progress")) ||
        !phase ||
        !record.execution ||
        phase.terminal === cloudConversationRunning(row)
    )
        return;
    if (
        phase.key === record.execution.key &&
        phase.state === record.execution.state &&
        phase.terminal === record.execution.terminal &&
        (phase.at === null
            ? isCloudWait(row.activity) || isUndatedCloudCompletion(row.activity)
            : phase.at === record.execution.at) &&
        phase.turnId === record.execution.turnId
    )
        return phase;
    return;
}

function projectedExecution(row: CloudConversation, record: CardRecord) {
    const phase = currentExecution(row, record);
    if (phase) return phase;
    const { execution } = record;
    if (
        execution?.state === "blocked" &&
        !execution.terminal &&
        row.activity?.turnId === execution.turnId
    )
        return execution;
    return;
}

function executionCaption(
    row: CloudConversation,
    record: CardRecord,
    phase: ReturnType<typeof currentExecution>,
) {
    if (row.archived) return;
    if (phase?.state === "in_progress") return "正在生成回复";
    if (phase?.state === "review") return "本轮已结束";
    if (phase?.state === "blocked") return phase.reason;
    if (record.cloudPhaseInvalidated || record.cloudHandoffTurn || row.phaseConflict)
        return "执行记录不一致，待核对";
    const activity = row.activity;
    if (
        activity?.pendingReply &&
        !row.running &&
        (!record.inputKey || record.inputKey === activity.turnId)
    )
        return activity.checkingReply
            ? "已收到回复，正在核对执行状态"
            : "已收到回复，尚未确认本轮结束";
    if (row.detailBehind && !activity) return "客户端尚未加载最新一轮";
    return undefined;
}

function projectCard(
    { owner: { accountScope: scope }, generation, client, submittedDrafts }: Visit,
    row: CloudConversation,
    projects: readonly CloudProject[],
    states: Snapshot["states"],
    record = emptyRecord,
    pending: CloudChange | undefined = undefined,
    writes = false,
    retryable = false,
): BoardSession {
    const id = cardId(scope, row.id);
    const project = projects.find(({ id }) => id === row.projectId);
    const recentReplyAt = cloudReplyTime(row);
    const { version, note, inputVersion, manual } = record;
    const state = cloudManagementState(record);
    const phase = projectedExecution(row, record);
    const reason = phase?.reason;
    const cloudStatus = executionCaption(row, record, phase);
    const awaitingIndex = submittedDrafts.has(row.id);
    const editable = !awaitingIndex && !row.archived && writableCloudOrigin(row.origin);
    return {
        id,
        ...projectTitle(row, retryable ? undefined : pending),
        source: "cloud",
        ...{ accessId: JSON.stringify([generation, id, row.origin]) },
        cloudSource: cloudSource(row.origin),
        ...(project && { cloudProject: project.title }),
        projectId: row.projectId ? cloudProjectKey(row.projectId) : null,
        archived: row.archived,
        ...(row.archived &&
            row.archiveConfirmedAt !== undefined && {
                archiveConfirmedAt: row.archiveConfirmedAt,
            }),
        ...clientActions(row, client, cloudWriteActions(row, writes, pending, retryable)),
        cloudManaged: true,
        cloudStatus,
        ...(phase && { cloudExecution: phase.state }),
        canDefer: editable,
        lifecycleManaged: true,
        readOnly: !editable,
        priority: record.priority ?? undefined,
        ...(awaitingIndex ? { canOpen: false } : activeCloudActions(row, generation, id, version)),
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
        sectionVersion: cloudSectionVersion(generation, id, version),
        manual: manual ?? false,
        ...(reason && { reason }),
    };
}

const archiveRecovery =
    "等待客户端确认上次操作。请点击「同步历史会话」。若仍待核对，待任务结束后完全退出客户端，重新启动增强版并再次同步。";

function recoveryReason(active: Visit, row: CloudConversation, record?: CardRecord) {
    if (active.client.offline) return "客户端已离线";
    if (record?.cloudRecordInvalid) return "本机会话记录损坏，请核对账本";
    if (record?.version && record.cloudOrigin !== row.origin) return "等待核对会话来源";
    if (row.archived) return;
    if (active.client.unavailable.has(row.id)) return "等待客户端重新确认会话信息";
    if (active.unsettled.get(row.id)?.change.kind === "archive") return archiveRecovery;
    if (active.unsettled.has(row.id)) return "等待客户端确认上次操作";
    if (active.submittedDrafts.has(row.id) && (!record || !currentExecution(row, record)))
        return "等待客户端确认首发会话";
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
    const live = active.client.offline ? [] : visibleCloudConversations(active);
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
    const project = (row: CloudConversation, writes: boolean) => {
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
        );
    };
    const cloud = live.filter((row) => !recovering(row)).map((row) => project(row, writes));
    for (const row of active.submittedDrafts.values())
        if (!recovering(row)) cloud.push(project(row, false));
    return {
        ...base,
        cloudLoading,
        ...(catalog?.cloudSync && !active.client.offline && { cloudSync: catalog.cloudSync }),
        cloudArchiveStatus: historyStatus(active),
        cloudActiveStatus: historyStatus(active),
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

function historyStatus(active: Visit): CloudHistoryStatus {
    return active.catalogRead ? "loading" : "incomplete";
}
function visibleCloudConversations(active: Visit) {
    return active.catalog?.conversations ?? active.recent ?? [];
}
function visibleCloudProjects(active: Visit) {
    return active.catalog?.projects ?? [];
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
    if (edit.intent === "edit-defer-reason") {
        if (typeof edit.deferReason !== "string")
            throw new Error("原搁置已失效，请重新核对当前会话");
        const lifecycle: CloudLifecycleWrite = { kind: edit.intent, reason: edit.deferReason };
        const record = decideCloudWrite(before, card.id, lifecycle);
        return { record: { ...record, version: before.version + 1 }, lifecycle };
    }
    const reason = edit.deferReason !== undefined ? { reason: edit.deferReason } : {};
    const choice =
        edit.intent === "set-cloud-state"
            ? edit.cloudState
            : edit.intent === "defer"
              ? "deferred"
              : undefined;
    if (
        edit.intent === "resume-automatic" &&
        typeof cloudEditEvidence(before, row.activity, cloudConversationRunning(row)) !== "object"
    )
        throw new Error(waitingForClient);
    const lifecycle: CloudLifecycleWrite = choice
        ? { kind: "place", state: choice, at: now, ...reason }
        : {
              kind: "intent",
              intent: "resume-automatic",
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
            client: { offline: false, checkedAt: 0, unavailable: new Set<ThreadId>() },
            since,
            cooldown,
            turnRetries: new Map(),
            generation: crypto.randomUUID(),
            writing: new Map(),
            undoRequested: new Set(),
            unsettled: new Map(),
            revisions: new Map(),
            deferredConfirmations: new Map(),
            submittedDrafts: new Map(),
            recovering: new Map(),
            replyTimes: new Map(),
            observation: createCloudObservation(
                {
                    current: () => assertVisit(active),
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
                    recheck(id, turnId) {
                        const row = loadedObservationTarget(active, id)?.previous;
                        if (row?.activity?.turnId === turnId && !row.activity.phase?.terminal)
                            return refreshClient(active);
                        return undefined;
                    },
                    directoryRead: () => active.catalogRead?.result,
                    published: publish,
                },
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
            !active.client.offline &&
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

    function confirmDraftProject(active: Visit, projectId: string) {
        if (!visibleCloudProjects(active).some((row) => row.id === projectId))
            throw new Error("云端项目已不可用，请刷新后重新选择");
    }

    function noteCatalogueLimit(active: Visit, error: unknown) {
        if (!isCloudRateLimited(error)) return false;
        if (active.cooldown.pauseAfter(error)) publish();
        return true;
    }

    function clientRecord(row: CloudConversation, record: CardRecord) {
        if (!writableCloudOrigin(row.origin)) throw new Error(waitingForClient);
        return { ...record, cloudOrigin: row.origin };
    }

    function clientSelection(row: CloudConversation) {
        return { id: row.id, expectedOrigin: row.origin };
    }

    function previousSelection(active: Visit, id: ThreadId) {
        const row = observedConversation(active, id) ?? active.submittedDrafts.get(id);
        return row ? clientSelection(row) : { id };
    }

    function sameClientSession(row: CloudConversation, exact: CloudConversation) {
        return row.id === exact.id && row.origin === exact.origin;
    }

    function matchesClientRecord(row: CloudConversation, record?: CardRecord) {
        return !record || record.cloudRecordInvalid === true || record.cloudOrigin === row.origin;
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
                      { action: "read", ...clientSelection(row), evidence: true },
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
        if (active.client.unavailable.has(row.id) || !observableClientRow(row)) return;
        if (!observationCanCommit(active, row.id, row.activity, record)) return;
        settleInterruption(active, row.id, row.activity, record);
        if (record && currentExecution(row, record)?.terminal && row.activity.turnId)
            active.observation.confirmed(row.id, row.activity.turnId);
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
            active.client.unavailable.add(row.id);
        }
    }

    function retainMissing(directory: ClientDirectory, previous?: CloudDirectory) {
        const live = new Set(directory.conversations.map((row) => row.id));
        const unavailable = new Set([...directory.conflicts, ...(directory.unverified ?? [])]);
        directory.withdrawn?.forEach((id) => {
            live.add(id);
        });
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
                if (
                    targets.has(row.id) &&
                    !row.storedOnly &&
                    !unavailable.has(row.id) &&
                    !active.writing.has(row.id) &&
                    !active.unsettled.has(row.id)
                )
                    ports.observeArchive?.(scope, cardId(scope, row.id), row.archived);
            }
    }

    function applyConcurrentRows(
        active: Visit,
        directory: ClientDirectory,
        newerRows: ReadonlyMap<ThreadId, CloudConversation>,
    ) {
        const withdrawn = new Set(directory.withdrawn);
        for (const id of withdrawn) active.submittedDrafts.delete(id);
        for (const row of newerRows.values())
            if (!withdrawn.has(row.id)) acceptRow(directory.conversations, row);
    }

    async function acceptClientDirectory(
        active: Visit,
        directory: ClientDirectory,
        newerRows: ReadonlyMap<ThreadId, CloudConversation>,
        manual: boolean,
    ) {
        const client = active.client;
        if (current() !== active) return;
        if (directory.coverage === "offline") {
            if (!client.offline) disconnectClient(active);
            return;
        }
        for (const id of [...active.undoRequested])
            if (!active.writing.has(id))
                await observeArchiveUndo(active.generation, id).catch(() => {});
        await reconcileWrites(active, directory, newerRows);
        assertVisit(active);
        const saved = await ports.load(active.owner.accountScope);
        assertVisit(active);
        applyConcurrentRows(active, directory, newerRows);
        isolateClientOrigins(active, directory, saved);
        client.unavailable = retainMissing(directory, active.catalog);
        directory.conversations.forEach((row) => {
            if (saved[cardId(active.owner.accountScope, row.id)]?.cloudRecordInvalid)
                client.unavailable.add(row.id);
        });
        forgetListedDrafts(active, directory.conversations);
        active.catalog = {
            ...directory,
            conversations: adoptClientRows(directory, active.catalog),
        };
        followNativeSubmission(active, directory, saved);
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
        const newerRows = new Map<ThreadId, CloudConversation>();
        const previous = active.catalog;
        for (const row of previous?.conversations ?? [])
            if (active.writing.has(row.id)) newerRows.set(row.id, row);
        const unavailable = client.unavailable;
        const retries = active.turnRetries;
        const pending = [...active.unsettled.keys()];
        const before = active.error;
        const available = () => current() === active;
        const recheck = active.observation.draftRecheck();
        const directoryRead = recheck
            ? recheck.then(() => {
                  assertVisit(active);
                  return read(active.owner);
              })
            : read(active.owner);
        const result = directoryRead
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
                    !sameJsonValue(pending, [...active.unsettled.keys()]) ||
                    !sameJsonValue(previous, active.catalog) ||
                    !sameJsonValue([...retries], [...active.turnRetries]) ||
                    !sameJsonValue([...unavailable], [...client.unavailable])
                )
                    publish();
            });
        active.catalogRead = { result, newerRows };
        return result;
    }

    function acceptRow(rows: CloudConversation[], row: CloudConversation) {
        const index = rows.findIndex((entry) => entry.id === row.id);
        if (index < 0) rows.push(row);
        else rows[index] = retainCloudReplyTime(row, cloudReplyTime(rows[index]));
    }

    function observedConversation(active: Visit, id: ThreadId) {
        return visibleCloudConversations(active).find((row) => row.id === id);
    }

    function prepareObservation(active: Visit, id: ThreadId) {
        const find = () => observedConversation(active, id) ?? active.submittedDrafts.get(id);
        const previous = find();
        const available = () => !active.writing.has(id) && find() === previous;
        return { available, previous };
    }

    function loadedObservationTarget(active: Visit, id: ThreadId) {
        const { previous, available } = prepareObservation(active, id);
        if (
            !previous ||
            active.client.unavailable.has(id) ||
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
        applyClientPhase(active, previous, activity);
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
                record: clientRecord(row, next),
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
        catalog: ClientDirectory,
        newerRows: ReadonlyMap<ThreadId, CloudConversation>,
    ) {
        const saved = await ports.pendingWrites?.(expected.owner.accountScope);
        assertVisit(expected);
        reconcileJournal(expected, catalog, newerRows, saved);
        for (const [id, pending] of expected.unsettled) {
            if (expected.cooldown.paused()) return;
            if (newerRows.has(id)) continue;
            try {
                const row = await readPending(expected, id, pending);
                assertVisit(expected);
                if (!row || newerRows.has(id) || expected.unsettled.get(id) !== pending) continue;
                acceptRow(catalog.conversations, row);
                settlePending(expected, row, pending.change);
            } catch (error) {
                assertVisit(expected);
                noteCatalogueLimit(expected, error);
            }
        }
    }

    function reconcileJournal(
        active: Visit,
        catalog: ClientDirectory,
        newer: ReadonlyMap<ThreadId, CloudConversation>,
        saved?: PendingCloudWrite[],
    ) {
        if (!saved) return;
        const skip = new Set([
            ...newer.keys(),
            ...catalog.conflicts,
            ...(catalog.unverified ?? []),
        ]);
        for (const write of saved) {
            if (supportedCloudChange(write.change) && !newer.has(write.id))
                rememberWrite(active, write);
            skip.add(write.id);
        }
        if (active.unsettled.size) reconcileReleased(active, catalog.conversations, skip);
    }

    function reconcileReleased(
        active: Visit,
        rows: CloudConversation[],
        skip: ReadonlySet<ThreadId>,
    ) {
        for (const row of rows) {
            const entry = active.unsettled.get(row.id);
            if (entry?.change.kind !== "archive" || skip.has(row.id)) continue;
            const previous = observedConversation(active, row.id);
            if (previous && sameClientSession(previous, row))
                settlePending(active, row, entry.change);
        }
    }

    function settlePending(active: Visit, row: CloudConversation, change: CloudChange) {
        active.unsettled.delete(row.id);
        active.undoRequested.delete(row.id);
        const scope = active.owner.accountScope;
        if (change.kind === "archive")
            ports.observeArchive?.(scope, cardId(scope, row.id), row.archived, "settled");
    }

    async function readPending(active: Visit, id: ThreadId, { change }: UnsettledWrite) {
        const row = await desktop.cloud(
            {
                action: "read",
                ...previousSelection(active, id),
                ...(change.kind === "archive" && { archiveVisit: active.generation }),
            },
            active.owner,
        );
        assertVisit(active);
        if (row.id !== id || row.storedOnly) return;
        if (change.kind !== "archive" || !ports.pendingWrites)
            return matchesCloudChange(change, row) ? row : undefined;
        const pending = await ports.pendingWrites(active.owner.accountScope);
        return pending.some((entry) => entry.id === id) ? undefined : row;
    }

    function rememberWrite(active: Visit, write: PendingCloudWrite) {
        const pending = { change: write.change, retryAt: write.retryAt ?? 0 };
        active.unsettled.set(write.id, pending);
        return pending;
    }

    function target(id: string) {
        const active = current();
        if (!active) throw new Error("当前工作区没有此云端会话");
        const matches = (item: CloudConversation) =>
            cardId(active.owner.accountScope, item.id) === id;
        const row =
            visibleCloudConversations(active).find(matches) ??
            [...active.submittedDrafts.values()].find(matches);
        if (!row) throw new Error("当前工作区没有此云端会话");
        if (active.client.unavailable.has(row.id)) throw new Error("等待客户端重新确认会话信息");
        const reason = recoveryReason(active, row);
        if (reason) throw new Error(reason);
        return { active, row };
    }

    async function readAccessTarget(active: Visit, row: CloudConversation, evidence?: true) {
        if (active.cooldown.paused()) throw new Error(cloudReadRateLimitMessage);
        const { available } = prepareObservation(active, row.id);
        const exact = await desktop
            .cloud(
                { action: "read", ...clientSelection(row), ...(evidence && { evidence }) },
                active.owner,
            )
            .catch((error: unknown) => {
                assertVisit(active);
                if (noteCatalogueLimit(active, error)) throw new Error(cloudReadRateLimitMessage);
                throw error;
            });
        assertVisit(active);
        requireClientRead(row, exact);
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
        const selected = target(id);
        const { active, row } = selected;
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
        { active, row }: ReturnType<typeof editableTarget>,
    ) {
        const { exact, available } = await readAccessTarget(active, row, true);
        assertEditableRow(active, exact);
        function requireCurrent() {
            assertVisit(active);
            const { row } = target(id);
            assertEditableRow(active, row);
            if (!available()) throw new Error("云端会话在核对期间已变更，请刷新");
            return row;
        }
        requireCurrent();
        return { exact, requireCurrent, available };
    }

    async function conversationForOpen(active: Visit, row: CloudConversation) {
        if (active.submittedDrafts.has(row.id)) return row;
        const { exact, available } = await readAccessTarget(active, row);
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
            (unsettled.change.kind === "archive" ||
                clock() < unsettled.retryAt ||
                !sameCloudWriteTarget(change, unsettled.change))
        )
            return unsettled.change;
        return active.writing.get(id);
    }

    function writeTarget(card: CloudCardConfirmation, change: CloudChange) {
        const result = target(card.id);
        if (result.active.submittedDrafts.has(result.row.id))
            return { status: "rejected" as const, message: "请等 App 同步新会话后再修改云端信息" };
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
        if (
            target(card.id).row !== row ||
            record.cloudRecordInvalid ||
            !matchesClientRecord(row, record.version ? record : undefined)
        )
            throw new Error("会话已变更，请重新核对");
        if (
            change.kind === "archive" &&
            change.archived &&
            (!change.turn ||
                !sameJsonValue(cloudArchiveSelection(row, record.version), change.turn))
        )
            throw new Error("会话已变更，请重新确认归档目标");
    }

    async function changeConversation(
        card: CloudCardConfirmation,
        request: { boardRoute: string; change: CloudChange } | SidebarArchiveWrite,
    ): Promise<CloudWriteResult> {
        const { change } = request;
        if (!supportedCloudChange(change))
            return { status: "rejected", message: nativeProjectOnly };
        const selected = writeTarget(card, change);
        if ("status" in selected) return selected;
        const { active, row } = selected;
        if (
            "sidebarArchive" in request &&
            (request.generation !== active.generation ||
                request.id !== row.id ||
                request.expectedOrigin !== row.origin ||
                active.unsettled.has(row.id))
        )
            throw new Error("侧栏归档目标已变更或上次操作待核对");
        await verifyNativeAction(active, card, row, change);
        const blocking = blockingWrite(active, row.id, change);
        if (blocking) return concurrentCloudWrite(change, blocking);
        return writeConversation(active, row, request);
    }

    async function writeConversation(
        active: Visit,
        row: CloudConversation,
        request: { boardRoute: string; change: CloudChange } | SidebarArchiveWrite,
    ): Promise<CloudWriteResult> {
        const { change } = request;
        active.undoRequested.delete(row.id);
        active.writing.set(row.id, change);
        active.catalogRead?.newerRows.set(row.id, row);
        let result: CloudWriteResult;
        try {
            result = await dispatchConversationChange(active, row, request);
            assertVisit(active);
            await applyWriteResult(active, row.id, change, result);
            if ("sidebarArchive" in request) publish();
        } catch (error) {
            if (current() === active) markUnsettled(active, row.id, change);
            if (change.kind !== "archive") throw error;
            result = { status: "pending" };
        } finally {
            finishConversationWrite(active, row.id);
        }
        if (
            active.undoRequested.delete(row.id) &&
            current() === active &&
            (await observeArchiveUndo(active.generation, row.id).catch(() => false))
        )
            return { status: "rejected", message: "客户端已撤销归档" };
        return result;
    }

    function finishConversationWrite(active: Visit, id: ThreadId) {
        active.writing.delete(id);
        const deferred = active.deferredConfirmations.get(id);
        active.deferredConfirmations.delete(id);
        if (deferred && current() === active)
            void receiveConfirmation(deferred.revision).catch(() => {});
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

    async function receiveConfirmation(revision: unknown) {
        const active = current();
        if (!active || typeof revision !== "number" || !Number.isSafeInteger(revision)) return;
        if (active.client.offline) return;
        const event = await ports.readConfirmation?.(active.owner.accountScope, revision);
        if (current() !== active || active.client.offline || !event || event.revision !== revision)
            return;
        return applyCurrentPeer(active, event);
    }

    async function applyCurrentPeer(active: Visit, event: CloudConfirmation) {
        const { id } = event.row;
        if (active.writing.has(id)) {
            if ((active.deferredConfirmations.get(id)?.revision ?? 0) < event.revision)
                active.deferredConfirmations.set(id, event);
            return;
        }
        const local = active.unsettled.get(id);
        if (!local) return applyPeerConfirmation(active, event);
        const pending = await ports.pendingWrites?.(active.owner.accountScope);
        if (current() !== active || active.writing.has(id) || active.unsettled.get(id) !== local)
            return;
        if (pending?.some((item) => item.id === id) ?? !matchesCloudChange(local.change, event.row))
            return;
        applyPeerConfirmation(active, event);
    }

    function applyPeerConfirmation(active: Visit, { row, revision }: CloudConfirmation) {
        const previous = observedConversation(active, row.id);
        if (!previous || !sameClientSession(previous, row)) return;
        const next = {
            ...previous,
            title: row.title,
            archived: row.archived,
            archiveConfirmedAt: row.archiveConfirmedAt,
            projectId: row.projectId,
            updatedAt: newestTimestamp(previous.updatedAt, row.updatedAt),
        };
        if (!acceptConfirmation(active, { row: next, revision })) return;
        const pending = active.unsettled.get(row.id);
        if (
            pending &&
            (pending.change.kind === "archive" || matchesCloudChange(pending.change, row))
        )
            settlePending(active, row, pending.change);
        else {
            const scope = active.owner.accountScope;
            ports.observeArchive?.(scope, cardId(scope, row.id), row.archived);
        }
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
        active.catalogRead?.newerRows.set(row.id, row);
    }

    async function dispatchConversationChange(
        active: Visit,
        row: CloudConversation,
        request: { boardRoute: string; change: CloudChange } | SidebarArchiveWrite,
    ): Promise<CloudWriteResult> {
        const { boardRoute, change } = request;
        const releaseRoute =
            boardRoute !== undefined && change.kind === "archive" && change.archived
                ? ports.protectArchive?.(boardRoute, row.id)
                : undefined;
        try {
            if ("sidebarArchive" in request) return await desktop.cloud(request, active.owner);
            return await desktop.cloud(
                {
                    action: "change",
                    ...clientSelection(row),
                    boardRoute: request.boardRoute,
                    generation: active.generation,
                    change,
                    ...(change.kind === "rename" && { retryPending: true as const }),
                },
                active.owner,
            );
        } finally {
            releaseRoute?.();
        }
    }

    function recheckDirectory(scope: unknown, force = true) {
        const active = current();
        if (!active || active.owner.accountScope !== scope) return;
        if (force || needsReconciliation(active, clock())) return refreshClient(active);
        return active.catalogRead?.result;
    }

    function followNativeSubmission(
        active: Visit,
        directory: ClientDirectory,
        saved: Record<string, CardRecord>,
    ) {
        const draft = directory.nativeSubmission;
        if (
            !draft ||
            active.client.unavailable.has(draft.id) ||
            active.unsettled.has(draft.id) ||
            directory.withdrawn?.includes(draft.id) ||
            saved[cardId(active.owner.accountScope, draft.id)]
        )
            return;
        if (rememberSubmittedDraft(active, draft.id, draft))
            active.observation.followNativeAssignment(draft.id, draft.turnId);
    }

    function rememberSubmittedDraft(active: Visit, id: ThreadId, draft: CloudDraftTarget) {
        if (active.submittedDrafts.has(id) || observedConversation(active, id)) return false;
        const at = clock() / 1000;
        active.submittedDrafts.set(id, {
            id,
            title: "新会话",
            projectId: draft.projectId,
            origin: "tpp",
            archived: false,
            createdAt: at,
            updatedAt: at,
        });
        return true;
    }

    function undoTarget(active: Visit, id: ThreadId) {
        const { previous, available } = prepareObservation(active, id);
        const pending = active.unsettled.get(id);
        if (!previous || (!pending && !previous.archived)) return;
        if (pending && (pending.change.kind !== "archive" || !pending.change.archived)) return;
        return { previous, available: () => available() && active.unsettled.get(id) === pending };
    }

    async function observeArchiveUndo(generation: unknown, id: ThreadId) {
        const active = current();
        if (!active || active.generation !== generation || active.client.offline) return;
        if (active.writing.has(id)) {
            active.undoRequested.add(id);
            return;
        }
        const target = undoTarget(active, id);
        if (!target) {
            active.undoRequested.delete(id);
            return;
        }
        if (!active.unsettled.has(id) && active.undoRequested.size < 64)
            active.undoRequested.add(id);
        const { previous, available } = target;
        const row = await desktop.cloud(
            {
                action: "read",
                ...clientSelection(previous),
                observe: true,
                archiveVisit: active.generation,
            },
            active.owner,
        );
        assertVisit(active);
        if (!available() || row.storedOnly || row.archived || !sameClientSession(previous, row))
            return;
        active.unsettled.delete(id);
        active.undoRequested.delete(id);
        acceptExactRow(active, row);
        ports.observeArchive?.(
            active.owner.accountScope,
            cardId(active.owner.accountScope, id),
            false,
            "settled",
        );
        publish();
        return true;
    }

    async function clientSnapshot<T extends Snapshot>(
        active: Visit,
        client: Visit["client"],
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
            return active?.client.offline ? undefined : active?.generation;
        },
        sync: () => {
            current();
        },
        async observeInBackground(source?: "timer") {
            const active = current();
            if (!active) return;
            if (source !== "timer" || needsReconciliation(active, clock()))
                await refreshClient(active);
            if (current() === active && !active.client.offline)
                await active.observation.runSubmissions();
        },
        recordsChanged() {
            if (current()) publish();
        },
        receiveConfirmation,
        clientDisconnected() {
            const active = current();
            if (active) disconnectClient(active);
        },
        invalidate: () => {
            visit = undefined;
            ports.publishGeneration?.();
        },
        followSubmission(generation: string, id: ThreadId, draft?: SubmittedCloudDraft) {
            const active = current();
            if (active?.generation !== generation || active.client.offline) return false;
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
        async snapshot<T extends Snapshot>(base: T, force: boolean, writes = false) {
            const active = current();
            if (!active || active.owner.accountScope !== base.accountScope) return base;
            return clientSnapshot(active, active.client, base, force, writes);
        },
        archivedPage: recheckDirectory,
        observeArchiveUndo,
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
            const { active, row } = target(id);
            if (!row.archived) throw new Error("当前云端会话不在归档历史中");
            if (active.cooldown.paused()) throw new Error(cloudReadRateLimitMessage);
            const { available } = prepareObservation(active, row.id);
            try {
                const result = await desktop.cloud(
                    { action: "archive-transcript", ...clientSelection(row) },
                    active.owner,
                );
                assertVisit(active);
                if (!available() || !sameClientSession(row, result.row))
                    throw new Error("归档会话已变更，请重新核对");
                return result.transcript;
            } catch (error) {
                assertVisit(active);
                if (noteCatalogueLimit(active, error)) throw new Error(cloudReadRateLimitMessage);
                throw error;
            }
        },
        nextActivePage: recheckDirectory,
        changeConversation: (
            card: CloudCardConfirmation,
            change: CloudChange,
            boardRoute: string,
        ) => changeConversation(card, { boardRoute, change }),
        async archiveFromSidebar(card: CloudCardConfirmation, request: SidebarArchiveWrite) {
            const result = await changeConversation(card, request);
            return archiveReply(result, card.id, true);
        },
        async openDraft(draft: CloudDraftTarget, pageId: string, boardRoute?: string) {
            const active = current();
            if (!active || active.client.offline)
                throw new Error("当前工作区的云端会话未启用或已离线");
            if (draft.projectId) confirmDraftProject(active, draft.projectId);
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
                record: clientRecord(verified.exact, {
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
            const { active, row } = target(id);
            const navigate = async (): Promise<ConversationTarget> => {
                requireOpenTarget(active, row);
                const latest = await conversationForOpen(active, row);
                attempt?.signal.throwIfAborted();
                assertVisit(active);
                requireOpenTarget(active, latest);
                requireOpenTarget(active, target(id).row);
                const { projectId } = latest;
                await desktop.cloud(
                    {
                        action: "open",
                        ...clientSelection(row),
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
            const { exact, requireCurrent, available } = await verifyEditableTarget(id, selected);
            if (edit.intent === "edit-defer-reason" && exact.activity?.phase) {
                const since = exact.recordEvidence?.since ?? active.since;
                const observed = observeCloudRecord(records[id], exact.activity, since);
                if (observed && cloudManagementState(observed) !== "deferred") {
                    await recordObservation(active, exact, since, available);
                    publish();
                    throw new Error("新一轮执行已接管原搁置，请重新核对当前会话");
                }
            }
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
                record: clientRecord(exact, record),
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
    return archiveReply(result, id, archived);
}

function archiveReply(result: CloudWriteResult, id: string, archived: boolean) {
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
        case "/api/archive":
        case "/api/archive-restore":
            return requestArchive(cloud, boardRoute, id, path === "/api/archive", body).catch(
                (error: unknown) =>
                    archiveReply(
                        { status: "rejected", message: errorText(error) },
                        id,
                        path === "/api/archive",
                    ),
            );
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
    let displayedVisit: string | undefined;
    function currentView(rows: SessionRows, visit?: string) {
        const current = board.snapshot();
        if (current.offline || !current.accountScope) return current;
        if (current.accountScope !== board.accountScope()) throw new Error("看板账号已变更");
        const cloudEnabled = board.cloudAccount()?.accountScope === current.accountScope;
        const projected = cloudEnabled && visit === cloud.generation() ? rows : undefined;
        return { ...withCloudRows(current, projected), cloudEnabled };
    }
    async function snapshot(
        path: "/api/sessions" | "/api/refresh",
        body?: object,
        origin?: HTMLElement,
        signal?: AbortSignal,
    ) {
        const force = path === "/api/refresh";
        if (force) await request(path, body, origin);
        const base = force ? board.snapshot() : await board.desktopSnapshot();
        signal?.throwIfAborted();
        if (!base.accountScope || base.offline) return base;
        if (!board.cloudAccount()) return { ...board.snapshot(), cloudEnabled: false };
        const visit = cloud.generation();
        const data = await cloud.snapshot(base, force, Boolean(boardRoute));
        signal?.throwIfAborted();
        if (!force) displayedVisit = visit;
        return currentView(data, visit);
    }

    const transport: BoardRequest = async (path, body, origin, signal) => {
        if (path === "/api/cloud-archive-page" && boardRoute) {
            const page = body as { accountScope?: unknown; next?: unknown } | undefined;
            return cloud.archivedPage(page?.accountScope, page?.next !== false);
        }
        if (path === "/api/cloud-active-page" && boardRoute)
            return cloud.nextActivePage(
                (body as { accountScope?: unknown } | undefined)?.accountScope,
            );
        if (path === "/api/sessions" || path === "/api/refresh")
            return snapshot(path, body, origin, signal);
        if (path === "/api/reply-sort-scope") return updateCloudReplyScope(cloud, request, body);
        const id = (body as { id?: unknown } | undefined)?.id;
        if (body && typeof id === "string" && cloud.owns(id))
            return cloudRequest(cloud, board, boardRoute, id, path, body);
        return request(path, body, origin, signal);
    };
    transport.currentAccess = (displayed) => currentView(displayed, displayedVisit);
    return transport;
}

async function updateCloudReplyScope(cloud: CloudBoard, request: BoardRequest, body?: object) {
    const input = body as { ids?: unknown; accountScope?: unknown };
    const ids: unknown = typeof input?.ids === "string" ? JSON.parse(input.ids) : null;
    if (!Array.isArray(ids) || ids.length > 20000 || !ids.every((id) => typeof id === "string"))
        return request("/api/reply-sort-scope", body);
    const localIds = ids.filter((id) => !cloud.owns(id));
    const result = await request("/api/reply-sort-scope", {
        ...input,
        ids: JSON.stringify(localIds),
    });
    return result;
}
