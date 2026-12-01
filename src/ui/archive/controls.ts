import { createApp, shallowRef } from "vue";
import type { BoardSnapshot, BoardWritePorts } from "../controller";
import { type BoardSession, sessionRevision } from "../session";
import type { ProjectTag } from "../shared/card/details";
import ArchiveHistory from "./ArchiveHistory.vue";

interface ArchivePorts extends BoardWritePorts {
    request(path: string, body?: object): Promise<unknown>;
    project(session: BoardSession): ProjectTag;
    date(timestamp?: number): string;
    dragActive(): boolean;
    editorOpen(): boolean;
}

interface ArchiveResult {
    item?: { status: string; message?: string };
}

function message(error: unknown) {
    return error instanceof Error ? error.message : String(error);
}

export function mountBoardArchive(host: HTMLElement, ports: ArchivePorts) {
    const rows = shallowRef<BoardSession[]>([]);
    const submitting = new Set<string>();
    const uncertain = new Map<string, { attemptId: string; message: string }>();
    let readingReceipts = false;
    const app = createApp(ArchiveHistory, {
        sessions: () => rows.value,
        project: (session: BoardSession) => ports.project(session).label,
        date: ports.date,
        read: (id: string) => ports.request("/api/archive-read", { id }),
        restore: restorePlacement,
    });
    app.mount(host);

    function cardActions(session: BoardSession) {
        const readOnly = session.readOnly !== false;
        const spinning = submitting.has(session.id) || session.archiveChecking === true;
        const receipt = uncertain.get(session.id);
        const archiveMessage = spinning ? undefined : (session.archiveMessage ?? receipt?.message);
        const pending = spinning || session.archivePending === true || receipt !== undefined;
        const available = !ports.busy() && !pending;
        return {
            readOnly,
            spinning,
            archiveMessage,
            canAdjust: !readOnly && available,
            canSubmit: available && !session.archiveRestorePending && session.canArchive === true,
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

    function announceRejection(item: ArchiveResult["item"]) {
        if (item?.status !== "newInput" && item?.status !== "rejected") return;
        ports.announce(item.message ?? "宿主拒绝归档", true);
    }

    async function archive(session: BoardSession, attemptId: string) {
        const { id, ...revision } = sessionRevision(session);
        const { updatedAt, archiveTurnId, archiveInputKey } = session;
        try {
            const { item } = (await ports.request("/api/archive", {
                id,
                attemptId,
                ...revision,
                updatedAt,
                ...(archiveTurnId !== undefined && { turnId: archiveTurnId }),
                ...(archiveInputKey !== undefined && { inputKey: archiveInputKey }),
            })) as ArchiveResult;
            if (item?.status === "archived" || item?.status === "verified")
                ports.announce("已归档会话");
            else announceRejection(item);
        } catch (error) {
            uncertain.set(id, { attemptId, message: `未收到归档回执：${message(error)}` });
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
                batches: { id: string; items: NonNullable<ArchiveResult["item"]>[] }[];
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
                request.message = `无法读回归档回执：${message(error)}`;
        } finally {
            readingReceipts = false;
            ports.render();
        }
    }

    function restorePlacement(id: string) {
        return whileSubmitting(id, async () => {
            try {
                const result = (await ports.request("/api/archive-restore", { id })) as {
                    message?: string;
                };
                ports.announce(result.message ?? "会话已恢复", Boolean(result.message));
                return result.message;
            } catch (error) {
                const reason = message(error);
                ports.announce(reason, true);
                return reason;
            }
        });
    }

    function updateBoard(next: BoardSnapshot) {
        rows.value = next.archivedSessions ?? [];
        for (const { id, archivePending, archived } of next.sessions)
            if (archivePending || archived) uncertain.delete(id);
        void reconcileLostReceipts();
    }

    return { cardActions, submitCard, restorePlacement, updateBoard, unmount: () => app.unmount() };
}
