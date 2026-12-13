import { errorText } from "../../error-text.js";
import type { ArchiveBatch, ArchiveItem } from "../../extensions/archive.js";
import type { BoardRequest, BoardSnapshot, BoardWritePorts } from "../controller";
import { type BoardSession, sessionRevision } from "../session";
import { matchesSession, type SessionChanges } from "../session-changes";
import type { ProjectTag } from "../shared/card/details";
import type { DesktopResults } from "./pilot";
import { type AccountResults, resultTarget } from "./recent-results";

interface ArchivePorts extends BoardWritePorts {
    windowRequest: BoardRequest;
    request: BoardRequest;
    project(session: BoardSession): ProjectTag;
    date(timestamp?: number): string;
    dragActive(): boolean;
    editorOpen(): boolean;
    desktopResults?: DesktopResults;
    displaySnapshot(): BoardSnapshot;
    changes: SessionChanges;
}

type ArchiveOutcome = Pick<ArchiveItem, "status" | "message">;

type PendingArchive = {
    session: BoardSession;
    archived: boolean;
    attemptId: string | undefined;
    owner: AccountResults | undefined;
    submitting: boolean;
    finish(): void;
};

function rejected(item?: ArchiveOutcome) {
    return item?.status === "newInput" || item?.status === "rejected";
}

function restoreState(session: BoardSession, states: BoardSnapshot["states"]) {
    if (session.cloudSource) return session.state;
    return session.state && Object.hasOwn(states, session.state) ? session.state : "review";
}

function observed(data: BoardSnapshot, id: string, archived: boolean) {
    return archived
        ? data.archivedSessions?.some((row) => row.id === id)
        : data.sessions.some((row) => row.id === id && !row.archived && !row.archiveRestorePending);
}

function archiveBody(session: BoardSession, attemptId: string) {
    const { id, ...revision } = sessionRevision(session);
    const { updatedAt, archiveTurnId, archiveInputKey, cloudArchiveTurn } = session;
    return {
        id,
        attemptId,
        ...revision,
        updatedAt,
        ...(archiveTurnId !== undefined && { turnId: archiveTurnId }),
        ...(archiveInputKey !== undefined && { inputKey: archiveInputKey }),
        ...(cloudArchiveTurn && { cloudArchiveTurn }),
    };
}

export function createBoardArchive(ports: ArchivePorts) {
    const uncertain = new Map<string, { attemptId: string; message: string }>();
    const pending = new Map<string, PendingArchive>();
    let readingReceipts = false;
    function loadCloudHistory(
        path: "/api/cloud-archive-page" | "/api/cloud-archive-entry",
        input: { next: boolean } | { id: string },
    ) {
        const { accountScope, cloudEnabled } = ports.snapshot();
        if (!accountScope || cloudEnabled !== true) return;
        return ports.request(path, { accountScope, ...input }).then(async (result) => {
            if (ports.snapshot().accountScope !== accountScope) return;
            ports.invalidateSnapshot();
            await ports.load();
            return result;
        });
    }
    const history = {
        sessions: () => ports.displaySnapshot().archivedSessions ?? [],
        cloudStatus: () => ports.snapshot().cloudArchiveStatus,
        loadCloud: (next: boolean) => loadCloudHistory("/api/cloud-archive-page", { next }),
        loadCloudEntry: (id: string) => loadCloudHistory("/api/cloud-archive-entry", { id }),
        project: (session: BoardSession) => ports.project(session).label,
        date: ports.date,
        busy: (session: BoardSession) => ports.changes.busy(ports.snapshot().accountScope, session),
        read: (id: string, signal: AbortSignal) =>
            ports.request("/api/archive-read", { id }, undefined, signal),
        restore: (session: BoardSession, inline: () => boolean) => restore(session, inline),
    };

    const usesPilot = (session: BoardSession) =>
        ports.snapshot().recentResults === true &&
        (Boolean(session.cloudSource) || (session.hostId === "local" && !session.remote));

    function pilotFor(session: BoardSession) {
        const pilot = ports.desktopResults;
        const account = pilot?.active.value;
        if (
            !ports.desktopResults ||
            !usesPilot(session) ||
            !account ||
            account.scope !== ports.snapshot().accountScope ||
            !pilot?.owns(account)
        )
            return;
        return { pilot, account };
    }

    function cardActions(session: BoardSession) {
        const readOnly = session.readOnly !== false;
        const account = pilotFor(session)?.account;
        const spinning = session.archiveChecking === true && !pending.has(session.id);
        const receipt = uncertain.get(session.id) ?? account?.archives.get(session.id);
        const archiveMessage = spinning ? undefined : (session.archiveMessage ?? receipt?.message);
        const unavailable =
            spinning ||
            session.archivePending ||
            receipt !== undefined ||
            account?.restoring.has(session.id) ||
            ports.changes.busy(ports.snapshot().accountScope, session);
        const available = !ports.busy() && !unavailable;
        const connectedPilot = !ports.desktopResults || !usesPilot(session) || account;
        return {
            readOnly,
            spinning,
            archiveMessage,
            canAdjust: !readOnly && available && session.lifecycleManaged === true,
            canOpenEditor: available && (!readOnly || session.canVerifyCloudEdit === true),
            canSubmit:
                Boolean(connectedPilot) &&
                available &&
                !session.archiveRestorePending &&
                session.canArchive === true,
        };
    }

    function settled(id: string) {
        const entry = pending.get(id);
        pending.delete(id);
        entry?.finish();
    }

    async function whileSubmitting<Result>(
        session: BoardSession,
        archived: boolean,
        submit: () => Promise<{ result?: Result; unconfirmed?: boolean }>,
        attemptId?: string,
    ) {
        const { id } = session;
        const { accountScope, states } = ports.snapshot();
        if (pending.has(id) || ports.changes.busy(accountScope, session)) return;
        const finish = ports.changes.patch(
            accountScope,
            session,
            archived
                ? {
                      archived: true,
                      archivedAt: Date.now() / 1000,
                  }
                : {
                      archived: false,
                      archiveRestorePending: false,
                      state: restoreState(session, states),
                  },
        );
        const owner = pilotFor(session)?.account;
        const entry = { session, archived, attemptId, finish, owner, submitting: true };
        pending.set(id, entry);
        ports.invalidateSnapshot();
        let unconfirmed = false;
        try {
            const outcome = await submit();
            unconfirmed = outcome.unconfirmed === true;
            return pending.get(id) === entry ? outcome.result : undefined;
        } finally {
            await ports.load();
            if (pending.get(id) === entry) {
                entry.submitting = false;
                if (!unconfirmed) settled(id);
                else update();
                ports.render();
            }
        }
    }

    function announceRejection(item: ArchiveOutcome | undefined) {
        if (item?.status !== "newInput" && item?.status !== "rejected") return;
        ports.announce(item.message ?? "宿主拒绝归档", true);
    }

    async function archive(session: BoardSession, attemptId: string) {
        const body = archiveBody(session, attemptId);
        const pilot = pilotFor(session);
        if (pilot && session.cloudSource) return submitCloud(pilot, session, true, body, attemptId);
        if (pilot) return archiveWithPilot(pilot, session, attemptId, body);
        if (ports.desktopResults && usesPilot(session)) return {};
        return archiveLegacy(session, attemptId, body);
    }

    async function archiveLegacy(session: BoardSession, attemptId: string, body: object) {
        const { id } = session;
        try {
            const { item } = (await ports.request("/api/archive", body)) as {
                item?: ArchiveOutcome;
            };
            if (pending.get(id)?.attemptId !== attemptId) return {};
            if (item?.status === "archived" || item?.status === "verified")
                ports.announce("已归档会话");
            else announceRejection(item);
            const unconfirmed = !item || item.status === "awaiting";
            if (unconfirmed && !session.cloudSource) uncertain.set(id, { attemptId, message: "" });
            return { unconfirmed };
        } catch (error) {
            if (pending.get(id)?.attemptId !== attemptId) return {};
            if (session.cloudSource) {
                ports.announce(errorText(error), true);
                return {};
            }
            uncertain.set(id, { attemptId, message: `未收到归档回执：${errorText(error)}` });
            await reconcileLostReceipts();
            return { unconfirmed: uncertain.has(id) };
        }
    }

    async function submitCloud(
        { pilot, account }: NonNullable<ReturnType<typeof pilotFor>>,
        session: BoardSession,
        archived: boolean,
        body: object,
        key: string = crypto.randomUUID(),
        inline = () => false,
    ) {
        const { cloudSource, threadId, cloudWriteRetry } = session;
        if (!cloudSource || !threadId) return {};
        return pilot.submitCloud(
            account,
            {
                key,
                target: resultTarget(session),
                threadId,
                archived,
                inline,
            },
            () => ports.windowRequest(archived ? "/api/archive" : "/api/archive-restore", body),
            cloudWriteRetry === true,
        );
    }

    async function archiveWithPilot(
        { pilot, account }: NonNullable<ReturnType<typeof pilotFor>>,
        session: BoardSession,
        attemptId: string,
        body: object,
    ) {
        await pilot.archive(account, { target: resultTarget(session), attemptId, body });
        const waiting = account.archives.get(session.id);
        if (waiting?.message && pilot.owns(account)) ports.announce(waiting.message, true);
        return { unconfirmed: waiting !== undefined };
    }

    async function submitCard(session: BoardSession) {
        const live = ports.snapshot().sessions.find((row) => matchesSession(session, row));
        if (!live || !cardActions(live).canSubmit || ports.dragActive() || ports.editorOpen())
            return;
        const attemptId = crypto.randomUUID();
        await whileSubmitting(session, true, () => archive(session, attemptId), attemptId);
    }

    async function reconcileLostReceipts() {
        if (readingReceipts || uncertain.size === 0) return;
        readingReceipts = true;
        try {
            const { batches } = (await ports.request("/api/archive-batches")) as {
                batches: Pick<ArchiveBatch, "id" | "items">[];
            };
            const receipts = new Map(batches.map(({ id, items }) => [id, items[0]]));
            for (const [id, { attemptId }] of uncertain)
                settleLostReceipt(id, receipts.get(attemptId));
        } catch (error) {
            for (const request of uncertain.values())
                request.message = `无法读回归档回执：${errorText(error)}`;
        } finally {
            readingReceipts = false;
            ports.render();
        }
    }

    function settleLostReceipt(id: string, item?: ArchiveOutcome) {
        if (!item || item.status === "awaiting") return;
        announceRejection(item);
        uncertain.delete(id);
        if (!pending.get(id)?.submitting && rejected(item)) settled(id);
    }

    function restorePlacement(id: string): Promise<string | undefined> | undefined {
        const session = ports.snapshot().sessions.find((session) => session.id === id);
        return session ? restore(session) : undefined;
    }

    function restore(session: BoardSession, inline: () => boolean = () => false) {
        const { id } = session;
        const pilot = pilotFor(session);
        const origin = session.cloudSource
            ? { id, sectionVersion: session.sectionVersion }
            : { id };
        if (pilot && session.cloudSource)
            return whileSubmitting(session, false, () =>
                submitCloud(pilot, session, false, origin, undefined, inline),
            );
        if (pilot)
            return whileSubmitting(session, false, async () => {
                const message = await pilot.pilot.restore(
                    pilot.account,
                    resultTarget(session),
                    inline,
                );
                if (message && !inline()) ports.announce(message, true);
                return {
                    result: message,
                    unconfirmed: message?.startsWith("未能确认恢复结果") === true,
                };
            });
        if (ports.desktopResults && usesPilot(session)) return Promise.resolve(undefined);
        return whileSubmitting(session, false, () => restoreLegacy(origin));
    }

    async function restoreLegacy(origin: {
        id: string;
        sectionVersion?: string | null;
    }): Promise<{ result?: string; unconfirmed?: boolean }> {
        const entry = pending.get(origin.id);
        try {
            const result = (await ports.request("/api/archive-restore", origin)) as {
                message?: string;
                pending?: boolean;
            };
            if (pending.get(origin.id) !== entry) return {};
            if (result.pending) return { unconfirmed: true };
            ports.announce(result.message ?? "会话已恢复", Boolean(result.message));
            return { result: result.message ?? "会话已恢复" };
        } catch (error) {
            if (pending.get(origin.id) !== entry) return {};
            const reason = errorText(error);
            ports.announce(reason, true);
            return { result: reason };
        }
    }

    function archiveRejected(id: string, entry: PendingArchive) {
        return entry.owner?.entries.value.some(
            (result) =>
                result.target.id === id &&
                result.key === entry.attemptId &&
                result.kind === "archive-rejected",
        );
    }

    function finished(data: BoardSnapshot, id: string, entry: PendingArchive) {
        if (entry.owner && !ports.desktopResults?.owns(entry.owner)) return true;
        const current = (entry.archived ? data.sessions : data.archivedSessions)?.find(
            (row) => row.id === id,
        );
        return (
            !entry.submitting &&
            (observed(data, id, entry.archived) ||
                archiveRejected(id, entry) ||
                current?.cloudWriteRetry)
        );
    }

    function checkPending(data: BoardSnapshot, rows: ReadonlyMap<string, BoardSession>) {
        for (const [id, entry] of pending) {
            if (!matchesSession(entry.session, rows.get(id))) {
                uncertain.delete(id);
                settled(id);
            } else if (finished(data, id, entry)) settled(id);
        }
    }

    function update() {
        const data = ports.snapshot();
        const active = ports.desktopResults?.active.value;
        const account = active?.scope === data.accountScope ? active : undefined;
        if (pending.size || account) {
            const rows = new Map(data.sessions.map((card) => [card.id, card]));
            for (const card of data.archivedSessions ?? []) rows.set(card.id, card);
            account?.retain(rows);
            checkPending(data, rows);
        }
        for (const { id, archived } of data.sessions) if (archived) uncertain.delete(id);
        void reconcileLostReceipts();
    }

    function dispose() {
        for (const id of pending.keys()) settled(id);
    }

    return { cardActions, submitCard, restorePlacement, update, history, dispose };
}
