import type { CloudArchiveSelection } from "../extensions/desktop/cloud-mutation.js";
import type { Card, RecoveringSession } from "../extensions/service.js";
import { isCloudState } from "../extensions/session-intent.js";
import { common } from "../i18n/common.js";
import { formatDateTime, searchTerms } from "../i18n/core.js";
import { scopeText } from "../i18n/scope.js";
import { cloudDefaultTitle } from "../i18n/wire/cloud.js";
import { serviceWire } from "../i18n/wire/serviceDetail.js";
import type { BoardSnapshot } from "./controller";

export function sessionDate(value?: number | null) {
    return value && Number.isFinite(value) && Math.abs(value) <= 8640000000000
        ? formatDateTime(value * 1000)
        : common("notRead");
}

type CardRevision = Pick<Card, "version" | "inputVersion" | "sectionVersion" | "note">;
type OlderCardFields = "hostId" | "threadId" | "state" | "presence" | "source";
export interface SessionAccess {
    id: string;
    hostId?: string;
    threadId?: string;
    accountScope?: string;
    accessId?: string;
    source?: string;
    cloudSource?: "work" | "unknown";
}

export type SessionRows = Pick<
    BoardSnapshot,
    "offline" | "accountScope" | "sessions" | "archivedSessions" | "recoveringSessions"
>;

export function withCloudRows<T extends SessionRows>(base: T, projected?: SessionRows) {
    if (
        !projected ||
        base.offline ||
        !base.accountScope ||
        projected.accountScope !== base.accountScope
    )
        return base;
    const cloud = (cards: BoardSession[] = []) => cards.filter((card) => card.source === "cloud");
    return {
        ...projected,
        ...base,
        sessions: [...base.sessions, ...cloud(projected.sessions)],
        archivedSessions: [...(base.archivedSessions ?? []), ...cloud(projected.archivedSessions)],
        recoveringSessions: [
            ...(base.recoveringSessions ?? []),
            ...(projected.recoveringSessions ?? []).filter((row) => row.cloudSource),
        ],
    };
}

export type SessionSummary = Omit<RecoveringSession, "reason" | "lastState">;
export function sessionSummaries(
    snapshot: Pick<
        BoardSnapshot,
        "sessions" | "archivedSessions" | "recoveringSessions" | "scanningSessions"
    >,
) {
    const seen = new Set(
        [...snapshot.sessions, ...(snapshot.archivedSessions ?? [])].map(({ id }) => id),
    );
    const visible: SessionSummary[] = [];
    for (const row of [
        ...(snapshot.recoveringSessions ?? []),
        ...(snapshot.scanningSessions ?? []),
    ]) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        const title = row.title.trim();
        visible.push({
            ...row,
            ...(title && title !== row.id && title !== row.threadId
                ? { title }
                : { title: serviceWire.untitled, titleMissing: true as const }),
        });
    }
    return visible;
}

export function sessionPreferenceKey(card: SessionAccess) {
    return JSON.stringify([
        card.accountScope,
        card.source,
        card.cloudSource,
        card.hostId,
        card.threadId,
        card.id,
    ]);
}

export function sessionVisitKey({ id, accessId }: SessionAccess) {
    return JSON.stringify([id, accessId]);
}

export type PreviewSession = SessionAccess &
    Pick<Card, "title" | "titleMissing" | "updatedAt"> &
    Partial<Pick<Card, "hostLabel" | "canOpen" | "previewTurnId">>;

export interface BoardSession
    extends PreviewSession,
        CardRevision,
        Partial<Omit<Card, keyof PreviewSession | keyof CardRevision | OlderCardFields>> {
    state: string | null;
    presence?: string;
    reviewExcerpt?: string;
    cloudProject?: string;
    cloudProjectMissing?: true;
    cloudManaged?: true;
    cloudStatus?: string | undefined;
    cloudExecution?: "in_progress" | "review" | "blocked";
    cloudArchiveTurn?: CloudArchiveSelection;
    confirmedCloudTitle?: string | null;
    cloudWriteRetry?: true;
    canVerifyCloudEdit?: true;
    canRename?: boolean;
    placementReason?: string;
    archivedAt?: number | undefined;
    archiveConfirmedAt?: number;
    checkedAt?: number | undefined;
}

export const cloudSourceLabels = {
    work: "ChatGPT Work",
    get unknown() {
        return common("unknownSource");
    },
};

export function userSessionTitle(session?: Pick<Card, "title" | "titleMissing">) {
    return session?.titleMissing ? undefined : session?.title;
}

export function confirmedSessionTitle(session?: BoardSession) {
    if (session?.confirmedCloudTitle === undefined) return userSessionTitle(session);
    return session.confirmedCloudTitle ?? undefined;
}

export function withSessionTitle(session: BoardSession, title: string): BoardSession {
    const { titleMissing: _old, ...facts } = session;
    return { ...facts, title };
}

function defaultTitle({ title, titleMissing }: Pick<Card, "title" | "titleMissing">) {
    if (titleMissing) return title === cloudDefaultTitle.draft ? "newSession" : "unnamed";
    return undefined;
}

export function sessionTitle(session: Pick<Card, "title" | "titleMissing">) {
    const key = defaultTitle(session);
    return key ? common(key) : session.title;
}

export function sessionSearchTerms(
    session: Pick<
        BoardSession,
        "title" | "titleMissing" | "hostLabel" | "hostId" | "cloudSource" | "cloudProjectMissing"
    >,
    ...details: (string | undefined)[]
) {
    const title = defaultTitle(session);
    const host =
        session.cloudSource === "unknown"
            ? common.catalog.unknownSource
            : session.cloudSource && cloudSourceLabels[session.cloudSource];
    const local = !session.cloudSource && (session.hostId === "local" || !session.hostLabel);
    return searchTerms(
        session.title,
        ...details,
        title && common.catalog[title],
        local ? scopeText.catalog.local : host,
        session.cloudProjectMissing && common.catalog.untitledProject,
    ).toLowerCase();
}

export function sessionHost(session: Pick<PreviewSession, "hostLabel" | "hostId" | "cloudSource">) {
    if (session.cloudSource) return cloudSourceLabels[session.cloudSource];
    return session.hostId === "local" || !session.hostLabel
        ? scopeText("local")
        : session.hostLabel;
}

export function cloudProjectName(
    session: Pick<BoardSession, "cloudProject" | "cloudProjectMissing">,
) {
    return session.cloudProjectMissing ? common("untitledProject") : session.cloudProject;
}

export function isCurrentBoardSession(card: BoardSession) {
    if (card.presence === "cachedUnknown" || card.catalogCurrent === false) return false;
    if (card.cloudSource) return card.cloudSource === "work" && card.source !== "codex";
    return (
        card.source !== "cloud" &&
        card.presence === "present" &&
        card.catalogCurrent === true &&
        card.canOpen !== false
    );
}

function codexDestination(card: BoardSession) {
    if (card.cloudSource || card.source === "cloud") return;
    if (card.state === "deferred") {
        const next = card.automaticState;
        if (next === "review" || next === "in_progress" || next === "blocked") return next;
    }
    if (card.canDefer === true && (card.state === "review" || card.state === "blocked"))
        return "deferred";
    return undefined;
}

export function canMoveSession(card: BoardSession) {
    return (
        card.lifecycleManaged === true &&
        !card.archived &&
        card.readOnly === false &&
        (card.cloudManaged === true || codexDestination(card) !== undefined)
    );
}

export function canResumeCloud(card: BoardSession) {
    return Boolean(card.cloudManaged && card.manual && card.cloudExecution && canMoveSession(card));
}

export function canChooseSessionState(card: BoardSession, state: string): boolean {
    return (
        isCloudState(state) &&
        canMoveSession(card) &&
        (card.cloudManaged === true || codexDestination(card) === state)
    );
}

export function sessionRevision({ id, version, inputVersion, sectionVersion }: BoardSession) {
    return { id, version, inputVersion, sectionVersion };
}

export function cardSelector(id: string) {
    return `.card[data-id="${CSS.escape(id)}"]`;
}
