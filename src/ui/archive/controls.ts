import { errorText } from "../../error-text.js";
import type { ArchiveBatch, ArchiveItem } from "../../extensions/archive.js";
import type { BoardWritePorts } from "../controller";
import { type BoardSession, sessionRevision } from "../session";
import type { ProjectTag } from "../shared/card/details";
import type { DesktopResults } from "./pilot";

interface ArchivePorts extends BoardWritePorts {
    openCloud(session: BoardSession): Promise<void>;
    request(path: string, body?: object): Promise<unknown>;
    project(session: BoardSession): ProjectTag;
    date(timestamp?: number): string;
    dragActive(): boolean;
    editorOpen(): boolean;
    desktopResults?: DesktopResults;
}

type ArchiveOutcome = Pick<ArchiveItem, "status" | "message">;

export function createBoardArchive(ports: ArchivePorts) {
    const submitting = new Set<string>();
    const uncertain = new Map<string, { attemptId: string; message: string }>();
    let readingReceipts = false;
    const history = {
        sessions: () => ports.snapshot().archivedSessions ?? [],
        project: (session: BoardSession) => ports.project(session).label,
        date: ports.date,
        read: (id: string) => ports.request("/api/archive-read", { id }),
        openCloud: ports.openCloud,
        restore: (session: BoardSession, inline: () => boolean) => restore(session, inline),
    };

    const usesPilot = (session: BoardSession) =>
        ports.snapshot().recentResults === true && session.hostId === "local" && !session.remote;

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
        const spinning =
            submitting.has(session.id) ||
            account?.restoring.has(session.id) ||
            session.archiveChecking === true;
        const receipt = uncertain.get(session.id) ?? account?.archives.get(session.id);
        const archiveMessage = spinning ? undefined : (session.archiveMessage ?? receipt?.message);
        const pending = spinning || session.archivePending === true || receipt !== undefined;
        const available = !ports.busy() && !pending;
        const connectedPilot = !ports.desktopResults || !usesPilot(session) || account;
        return {
            readOnly,
            spinning,
            archiveMessage,
            canAdjust: !readOnly && available,
            canSubmit:
                Boolean(connectedPilot) &&
                available &&
                !session.archiveRestorePending &&
                session.canArchive === true,
        };
    }

    async function whileSubmitting<Result>(id: string, submit: () => Promise<Result>) {
        if (submitting.has(id)) return;
        submitting.add(id);
        ports.invalidateSnapshot();
        ports.render();
        try {
            return await submit();
        } finally {
            await ports.load();
            submitting.delete(id);
            ports.render();
        }
    }

    function announceRejection(item: ArchiveOutcome | undefined) {
        if (item?.status !== "newInput" && item?.status !== "rejected") return;
        ports.announce(item.message ?? "宿主拒绝归档", true);
    }

    async function archive(session: BoardSession, attemptId: string) {
        const { id, ...revision } = sessionRevision(session);
        const { updatedAt, archiveTurnId, archiveInputKey } = session;
        const body = {
            id,
            attemptId,
            ...revision,
            updatedAt,
            ...(archiveTurnId !== undefined && { turnId: archiveTurnId }),
            ...(archiveInputKey !== undefined && { inputKey: archiveInputKey }),
        };
        const pilot = pilotFor(session);
        if (pilot) {
            const { title, hostLabel } = session;
            return pilot.pilot.archive(pilot.account, {
                target: { id, title, hostLabel },
                attemptId,
                body,
            });
        }
        if (ports.desktopResults && usesPilot(session)) return;
        try {
            const { item } = (await ports.request("/api/archive", body)) as {
                item?: ArchiveOutcome;
            };
            if (item?.status === "archived" || item?.status === "verified")
                ports.announce("已归档会话");
            else announceRejection(item);
        } catch (error) {
            if (session.cloudSource) {
                ports.announce(errorText(error), true);
                return;
            }
            uncertain.set(id, { attemptId, message: `未收到归档回执：${errorText(error)}` });
            await reconcileLostReceipts();
        }
    }

    async function submitCard(session: BoardSession) {
        if (!cardActions(session).canSubmit || ports.dragActive() || ports.editorOpen()) return;
        const attemptId = crypto.randomUUID();
        await whileSubmitting(session.id, () => archive(session, attemptId));
    }

    async function reconcileLostReceipts() {
        if (readingReceipts || uncertain.size === 0) return;
        readingReceipts = true;
        try {
            const { batches } = (await ports.request("/api/archive-batches")) as {
                batches: Pick<ArchiveBatch, "id" | "items">[];
            };
            const receipts = new Map(batches.map(({ id, items }) => [id, items[0]]));
            for (const [id, { attemptId }] of uncertain) {
                const item = receipts.get(attemptId);
                if (!item || item.status === "awaiting") continue;
                announceRejection(item);
                uncertain.delete(id);
            }
        } catch (error) {
            for (const request of uncertain.values())
                request.message = `无法读回归档回执：${errorText(error)}`;
        } finally {
            readingReceipts = false;
            ports.render();
        }
    }

    function restorePlacement(id: string): Promise<string | undefined> | undefined {
        const session = ports.snapshot().sessions.find((session) => session.id === id);
        return session ? restore(session) : undefined;
    }

    function restore(session: BoardSession, inline: () => boolean = () => false) {
        const { id, title, hostLabel } = session;
        const pilot = pilotFor(session);
        if (pilot)
            return whileSubmitting(id, async () => {
                const message = await pilot.pilot.restore(
                    pilot.account,
                    { id, title, hostLabel },
                    inline,
                );
                if (message && !inline()) ports.announce(message, true);
                return message;
            });
        if (ports.desktopResults && usesPilot(session)) return Promise.resolve(undefined);
        return whileSubmitting(id, () => restoreLegacy(id));
    }

    async function restoreLegacy(id: string) {
        try {
            const result = (await ports.request("/api/archive-restore", { id })) as {
                message?: string;
            };
            ports.announce(result.message ?? "会话已恢复", Boolean(result.message));
            return result.message ?? "会话已恢复";
        } catch (error) {
            const reason = errorText(error);
            ports.announce(reason, true);
            return reason;
        }
    }

    function update() {
        for (const { id, archivePending, archived } of ports.snapshot().sessions)
            if (archivePending || archived) uncertain.delete(id);
        void reconcileLostReceipts();
    }

    return { cardActions, submitCard, restorePlacement, update, history };
}
