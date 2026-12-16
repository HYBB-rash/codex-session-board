import { errorText } from "../../error-text.js";
import {
    type ArchiveBatch,
    type ArchiveItem,
    ArchivePreconditionError,
} from "../../extensions/archive.js";
import type { BoardRequest, BoardSnapshot, BoardWritePorts } from "../controller";
import type { BoardSession } from "../session";
import { matchesSession, type SessionChanges } from "../session-changes";
import type { ProjectTag } from "../shared/card/details";
import { archiveBody, attemptKey, type PendingArchive, sameArchiveRevision } from "./attempts.js";
import type { DesktopResults } from "./pilot";
import { resultTarget } from "./recent-results";

interface ActionPorts extends BoardWritePorts {
    announce(message: string, error?: boolean, session?: BoardSession): void;
    windowRequest: BoardRequest;
    request: BoardRequest;
    dragActive(): boolean;
    editorOpen(): boolean;
    desktopResults?: DesktopResults;
    changes: SessionChanges;
}

interface ArchivePorts extends ActionPorts {
    project(session: BoardSession): ProjectTag;
    date(timestamp?: number): string;
    displaySnapshot(): BoardSnapshot;
}

type ArchiveOutcome = Pick<ArchiveItem, "status" | "message" | "id">;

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

function archiveProgress(
    session: BoardSession,
    operation: PendingArchive | undefined,
    waiting: boolean,
) {
    if (operation?.archived) return operation.submitting ? "归档中" : "待核对";
    if (session.archiveChecking) return "归档中";
    if (session.archivePending || waiting) return "待核对";
    return;
}

export function createBoardArchive(ports: ArchivePorts) {
    const actions = createArchiveActions(ports);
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
        restore: (session: BoardSession, inline: () => boolean) => actions.restore(session, inline),
    };

    let pressed: BoardSession | undefined;
    let last: { key: string; x: number; y: number; at: number } | undefined;
    function press(session: BoardSession) {
        pressed = session;
    }
    function click(session: BoardSession, event: MouseEvent) {
        const selected = pressed;
        pressed = undefined;
        if (!event.detail) return actions.submitCard(session);
        const { clientX: x, clientY: y, timeStamp: at } = event;
        const key = attemptKey(session);
        const replaced =
            last &&
            last.key !== key &&
            at - last.at < 500 &&
            Math.hypot(x - last.x, y - last.y) <= 6;
        if (event.detail > 1 || replaced || !selected || !matchesSession(selected, session)) {
            ports.announce("请重新选择要归档的会话", true, session);
            return;
        }
        last = { key, x, y, at };
        return actions.submitCard(selected);
    }
    return { ...actions, history, click, press };
}

export function createArchiveActions(ports: ActionPorts) {
    const attempts = ports.changes.archives;
    const { pending, uncertain, settle } = attempts;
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
        const key = attemptKey(session);
        const operation = pending.get(key);
        const spinning = session.archiveChecking === true && !operation;
        const receipt = uncertain.get(key) ?? account?.archives.get(session.id);
        const archiveMessage = spinning ? undefined : (session.archiveMessage ?? receipt?.message);
        const progress = archiveProgress(
            session,
            operation,
            Boolean(receipt || account?.cloudArchives.get(session.id)?.archived),
        );
        const unavailable =
            progress ||
            account?.restoring.has(session.id) ||
            ports.changes.busy(ports.snapshot().accountScope, session);
        const available = !ports.busy() && !unavailable;
        const connectedPilot = !ports.desktopResults || !usesPilot(session) || account;
        return {
            readOnly,
            spinning,
            progress,
            archiveMessage,
            canAdjust: !readOnly && available && session.lifecycleManaged === true,
            canOpenEditor: available && (!readOnly || session.canVerifyCloudEdit === true),
            canSubmit:
                Boolean(connectedPilot) &&
                available &&
                !session.archived &&
                !session.archiveRestorePending &&
                session.canArchive === true,
        };
    }

    async function whileSubmitting<Result>(
        session: BoardSession,
        archived: boolean,
        submit: () => Promise<{ result?: Result; unconfirmed?: boolean }>,
        attemptId?: string,
    ) {
        const key = attemptKey(session);
        const { accountScope, states } = ports.snapshot();
        if (pending.has(key) || ports.changes.busy(accountScope, session)) return;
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
        pending.set(key, entry);
        ports.invalidateSnapshot();
        let unconfirmed = false;
        try {
            const outcome = await submit();
            unconfirmed = outcome.unconfirmed === true;
            return pending.get(key) === entry ? outcome.result : undefined;
        } finally {
            await reconcileSubmission(key, entry, unconfirmed);
        }
    }

    async function reconcileSubmission(key: string, entry: PendingArchive, unconfirmed: boolean) {
        if (pending.get(key) !== entry) return;
        await ports.load();
        if (pending.get(key) !== entry) return;
        if (unconfirmed) {
            pending.set(key, { ...entry, submitting: false });
            update();
        } else settle(key);
        ports.render();
    }

    function announceRejection(item: ArchiveOutcome | undefined, session?: BoardSession) {
        if (item?.status !== "newInput" && item?.status !== "rejected") return;
        ports.announce(item.message ?? "宿主拒绝归档", true, session);
    }

    async function archive(session: BoardSession, attemptId: string) {
        const body = archiveBody(session, attemptId);
        const pilot = pilotFor(session);
        if (pilot && session.cloudSource) return submitCloud(pilot, session, true, body, attemptId);
        if (pilot) return archiveWithPilot(pilot, session, attemptId, body);
        if (ports.desktopResults && usesPilot(session)) return {};
        return archiveLegacy(session, attemptId, body);
    }

    function confirmedReceipt(session: BoardSession, item?: ArchiveOutcome) {
        if (item?.id !== undefined && item.id !== session.id)
            throw new Error("归档回执与目标会话不符");
        if (item?.status === "undone") {
            ports.announce("会话已恢复");
            return true;
        }
        if (item?.status === "archived" || item?.status === "verified") {
            ports.announce("已归档会话");
            return true;
        }
        announceRejection(item, session);
        if (!rejected(item)) ports.announce("归档结果待核对，请刷新查看", true, session);
        return rejected(item);
    }

    async function archiveLegacy(session: BoardSession, attemptId: string, body: object) {
        const key = attemptKey(session);
        try {
            const { item } = (await ports.windowRequest("/api/archive", body)) as {
                item?: ArchiveOutcome;
            };
            if (pending.get(key)?.attemptId !== attemptId) return {};
            const unconfirmed = !confirmedReceipt(session, item);
            if (unconfirmed && !session.cloudSource) uncertain.set(key, { attemptId, message: "" });
            return { unconfirmed };
        } catch (error) {
            if (pending.get(key)?.attemptId !== attemptId) return {};
            if (session.cloudSource || error instanceof ArchivePreconditionError) {
                ports.announce(errorText(error), true, session);
                return {};
            }
            uncertain.set(key, { attemptId, message: `未收到归档回执：${errorText(error)}` });
            await reconcileLostReceipts();
            return { unconfirmed: uncertain.has(key) };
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
        const outcome = await pilot.submitCloud(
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
        if (outcome.unconfirmed && pilot.owns(account)) {
            const message = archived ? "归档结果待核对，请刷新查看" : "恢复结果待核对，请刷新查看";
            if (inline()) return { ...outcome, result: message };
            ports.announce(message, true, session);
        }
        return outcome;
    }

    async function archiveWithPilot(
        { pilot, account }: NonNullable<ReturnType<typeof pilotFor>>,
        session: BoardSession,
        attemptId: string,
        body: object,
    ) {
        await pilot.archive(account, { target: resultTarget(session), attemptId, body });
        const waiting = account.archives.get(session.id);
        if (waiting?.message && pilot.owns(account)) ports.announce(waiting.message, true, session);
        return { unconfirmed: waiting !== undefined };
    }

    async function submitCard(session: BoardSession) {
        const data = ports.snapshot();
        const live =
            data.sessions.find((row) => matchesSession(session, row)) ??
            data.recoveringSessions?.find((row) => matchesSession(session, row.archiveTarget))
                ?.archiveTarget;
        if (!live || ports.dragActive() || ports.editorOpen()) return;
        if (!sameArchiveRevision(session, live) || !cardActions(live).canSubmit) {
            ports.announce(live.archiveReason ?? "会话已变更，请核对后再归档", true, live);
            return;
        }
        const attemptId = crypto.randomUUID();
        const results = pilotFor(live)?.account;
        await whileSubmitting(live, true, () => archive(live, attemptId), attemptId);
        const receipt = results?.entries.value.find((entry) => entry.key === attemptId);
        if (results && receipt?.kind === "archive-rejected" && ports.desktopResults?.owns(results))
            ports.announce(receipt.message, true, live);
    }

    async function reconcileLostReceipts() {
        if (attempts.readingReceipts || uncertain.size === 0) return;
        attempts.readingReceipts = true;
        const requested = [...uncertain];
        try {
            const { batches } = (await ports.request("/api/archive-batches")) as {
                batches: Pick<ArchiveBatch, "id" | "items">[];
            };
            const receipts = new Map(batches.map(({ id, items }) => [id, items[0]]));
            for (const [key, request] of requested)
                if (uncertain.get(key) === request)
                    settleLostReceipt(key, receipts.get(request.attemptId));
        } catch (error) {
            for (const [, request] of requested)
                request.message = `无法读回归档回执：${errorText(error)}`;
        } finally {
            attempts.readingReceipts = false;
            ports.render();
        }
    }

    function settleLostReceipt(id: string, item?: ArchiveOutcome) {
        const entry = pending.get(id);
        if (
            !entry ||
            !item ||
            item.id !== entry.session.id ||
            item.status === "awaiting" ||
            item.status === "pending"
        )
            return;
        announceRejection(item, entry.session);
        uncertain.delete(id);
        if (!entry.submitting && (rejected(item) || item.status === "undone")) settle(id);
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
        return whileSubmitting(session, false, () => restoreLegacy(origin, attemptKey(session)));
    }

    async function restoreLegacy(
        origin: {
            id: string;
            sectionVersion?: string | null;
        },
        key: string,
    ): Promise<{ result?: string; unconfirmed?: boolean }> {
        const entry = pending.get(key);
        try {
            const result = (await ports.request("/api/archive-restore", origin)) as {
                message?: string;
                pending?: boolean;
            };
            if (pending.get(key) !== entry) return {};
            if (result.pending) return { unconfirmed: true };
            ports.announce(result.message ?? "会话已恢复", Boolean(result.message));
            return { result: result.message ?? "会话已恢复" };
        } catch (error) {
            if (pending.get(key) !== entry) return {};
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
        if (
            !entry.submitting &&
            entry.session.cloudSource &&
            entry.owner &&
            !entry.owner.cloudArchives.has(id)
        )
            return true;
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

    function checkPending(
        data: BoardSnapshot,
        rows: ReadonlyMap<string, BoardSession>,
        cloudPending: boolean,
    ) {
        for (const [key, entry] of pending) {
            if (
                cloudPending &&
                entry.session.cloudSource &&
                data.accountScope === entry.session.accountScope
            )
                continue;
            const { id } = entry.session;
            if (!matchesSession(entry.session, rows.get(id)) || finished(data, id, entry))
                settle(key);
        }
    }

    function update(cloudPending = false) {
        const data = ports.snapshot();
        const active = ports.desktopResults?.active.value;
        const account = active?.scope === data.accountScope ? active : undefined;
        if (pending.size || account) {
            const rows = archiveRows(data);
            if (!cloudPending) account?.retain(rows);
            checkPending(data, rows, cloudPending);
        }
        void reconcileLostReceipts();
    }

    return { cardActions, submitCard, restorePlacement, restore, update };
}

function archiveRows(data: BoardSnapshot) {
    const rows = new Map(data.sessions.map((card) => [card.id, card]));
    for (const { archiveTarget } of data.recoveringSessions ?? [])
        if (archiveTarget) rows.set(archiveTarget.id, archiveTarget);
    for (const card of data.archivedSessions ?? []) rows.set(card.id, card);
    return rows;
}
