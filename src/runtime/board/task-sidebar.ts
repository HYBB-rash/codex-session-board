import { errorText } from "../../error-text.js";
import {
    readCloudArchiveTurn,
    type SidebarArchiveWrite,
} from "../../extensions/desktop/cloud-mutation.js";
import { accountKey, cloudThreadId, isUuid } from "../../extensions/desktop/identity.js";
import { withSidebarArchive } from "../../extensions/desktop/sidebar-archive.js";
import type { BoardService } from "../../extensions/service.js";
import { runtimeIssue } from "../../i18n/wire/runtime.js";
import { isRecord, sameJsonValue } from "../../object.js";
import type { DesktopResults } from "../../ui/archive/pilot.js";
import type { BoardSnapshot } from "../../ui/controller.js";
import { type BoardSession, withCloudRows } from "../../ui/session.js";
import type { CloudBoard } from "./authority/ports/window.js";

type BaseSnapshot = ReturnType<BoardService["snapshot"]>;
type TaskSidebarSnapshot = Omit<BaseSnapshot, "sessions" | "archivedSessions"> &
    Pick<BoardSnapshot, "sessions" | "archivedSessions" | "cloudProjects">;

export type TaskSidebarBoard = ReturnType<typeof createTaskSidebarBoard>;

export function createTaskSidebarBoard(
    board: Pick<
        BoardService,
        "accountScope" | "cloudAccount" | "snapshot" | "subscribe" | "refresh" | "request"
    > &
        Partial<Pick<BoardService, "requestRecentArchive">>,
    cloud: Pick<
        CloudBoard,
        "snapshot" | "subscribe" | "owns" | "open" | "edit" | "generation" | "archiveFromSidebar"
    >,
    desktopResults?: DesktopResults,
    container?: HTMLElement,
) {
    const activations = new Set<() => void>();
    const cloudEnabled = (scope: string) => board.cloudAccount()?.accountScope === scope;
    function enabled(snapshot: BaseSnapshot) {
        return !snapshot.offline && cloudEnabled(snapshot.accountScope);
    }

    async function read(snapshot: TaskSidebarSnapshot): Promise<TaskSidebarSnapshot> {
        const visit = cloud.generation();
        const merged = await cloud.snapshot(snapshot, false, true);
        const current = board.snapshot();
        return visit && enabled(current) && visit === cloud.generation()
            ? withCloudRows(current, merged)
            : current;
    }

    async function archiveCloud(card: BoardSession, body: Record<string, unknown>) {
        const owner = board.cloudAccount();
        const generation = cloud.generation();
        const id = owner && cloudThreadId(owner.accountScope, card.id);
        const { attemptId, cloudArchiveTurn, sectionVersion } = body;
        const turn = readCloudArchiveTurn(cloudArchiveTurn);
        const title = container?.shadowRoot?.querySelector(
            `[data-task-id="${CSS.escape(card.id)}"]`,
        );
        if (
            !container ||
            !title?.checkVisibility({ visibilityProperty: true }) ||
            !generation ||
            !owner ||
            !id ||
            card.threadId !== id ||
            card.accountScope !== owner.accountScope ||
            !isUuid(attemptId) ||
            !turn ||
            !sameJsonValue(turn, card.cloudArchiveTurn) ||
            !card.canArchive ||
            sectionVersion !== card.sectionVersion ||
            card.cloudSource !== "work"
        )
            throw new Error(runtimeIssue.eligibility);
        const write: SidebarArchiveWrite = {
            action: "change",
            id,
            sidebarArchive: attemptId,
            generation,
            expectedOrigin: "tpp",
            change: { kind: "archive", archived: true, updatedAt: card.updatedAt, turn },
        };
        return withSidebarArchive(
            container,
            { ...owner, ...write },
            () => {
                const current = board.cloudAccount();
                return (
                    !!current &&
                    accountKey(current) === accountKey(owner) &&
                    cloud.generation() === generation
                );
            },
            () => cloud.archiveFromSidebar(card, write),
        );
    }

    return {
        desktopResults,
        async archive(body: object, card: BoardSession) {
            if (!isRecord(body)) throw new Error(runtimeIssue.archive);
            const { id } = body;
            if (id !== card.id || card.accountScope !== board.accountScope())
                throw new Error(runtimeIssue.changed);
            if (card.cloudSource || cloud.owns(card.id)) {
                try {
                    return await archiveCloud(card, body);
                } catch (error) {
                    return { item: { id: card.id, status: "rejected", message: errorText(error) } };
                }
            }
            return board.requestRecentArchive && card.accountScope
                ? board.requestRecentArchive("/api/archive", body, card.accountScope)
                : board.request("/api/archive", body);
        },
        receipts: () => board.request("/api/archive-batches"),
        accountScope: board.accountScope,
        cloudEnabled,
        async activate() {
            for (const notify of activations) notify();
            await board.refresh();
        },
        snapshot: (): TaskSidebarSnapshot => board.snapshot(),
        subscribe(
            accept: (snapshot: TaskSidebarSnapshot, cloudPending?: boolean) => void,
            visible: () => boolean,
        ) {
            let generation = 0;
            let displayed: TaskSidebarSnapshot | undefined;
            let displayedVisit: string | undefined;
            const publish = (
                snapshot: TaskSidebarSnapshot,
                visit?: string,
                cloudPending = false,
            ) => {
                displayed = snapshot;
                displayedVisit = visit;
                accept(snapshot, cloudPending);
            };
            const update = (snapshot: BaseSnapshot, cloudChanged = false) => {
                const visit = enabled(snapshot) ? cloud.generation() : undefined;
                if (!visit) {
                    generation++;
                    publish(snapshot);
                    return;
                }
                const retained = visit === displayedVisit ? displayed : undefined;
                publish(withCloudRows(snapshot, retained), retained && visit, !retained);
                if (!visible() && !(cloudChanged && retained)) return;
                const request = ++generation;
                void read(snapshot).then(
                    (merged) => {
                        if (request === generation) publish(merged, visit);
                    },
                    () => {
                        if (request === generation) publish(board.snapshot());
                    },
                );
            };
            const activate = () => update(board.snapshot());
            activations.add(activate);
            const stop = board.subscribe(update);
            const stopCloud = cloud.subscribe(() => {
                if (visible() || displayedVisit) update(board.snapshot(), true);
            });
            return () => {
                generation++;
                activations.delete(activate);
                stopCloud();
                stop();
            };
        },
        async refresh(): Promise<TaskSidebarSnapshot> {
            await board.refresh();
            const base = board.snapshot();
            return enabled(base) ? read(base) : base;
        },
        async open(id: string) {
            if (cloud.owns(id)) {
                await cloud.open(id);
                return;
            }
            await board.request("/api/open", { id });
        },
        save(edit?: object) {
            const { id } = isRecord(edit) ? edit : {};
            if (!edit || typeof id !== "string") throw new Error(runtimeIssue.state);
            return cloud.owns(id)
                ? cloud.edit(board.snapshot(), edit)
                : board.request("/api/state", edit);
        },
    };
}
