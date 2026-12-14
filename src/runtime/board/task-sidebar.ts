import type { BoardService } from "../../extensions/service.js";
import { isRecord } from "../../object.js";
import type { DesktopResults } from "../../ui/archive/pilot.js";
import type { BoardSnapshot } from "../../ui/controller.js";
import { withCloudRows } from "../../ui/session.js";
import type { CloudBoard } from "./authority/ports/window.js";

type BaseSnapshot = ReturnType<BoardService["snapshot"]>;
type TaskSidebarSnapshot = Omit<BaseSnapshot, "sessions" | "archivedSessions"> &
    Pick<BoardSnapshot, "sessions" | "archivedSessions" | "cloudProjects">;

export type TaskSidebarBoard = ReturnType<typeof createTaskSidebarBoard>;

export function createTaskSidebarBoard(
    board: Pick<
        BoardService,
        "accountScope" | "cloudAccount" | "snapshot" | "subscribe" | "refresh" | "request"
    >,
    cloud: Pick<CloudBoard, "snapshot" | "subscribe" | "owns" | "open" | "edit" | "generation">,
    desktopResults?: DesktopResults,
) {
    const cloudEnabled = (scope: string) => board.cloudAccount()?.accountScope === scope;
    function enabled(snapshot: BaseSnapshot) {
        return cloudEnabled(snapshot.accountScope);
    }

    async function read(snapshot: TaskSidebarSnapshot): Promise<TaskSidebarSnapshot> {
        const visit = cloud.generation();
        const merged = await cloud.snapshot(snapshot, false, true);
        const current = board.snapshot();
        return visit && enabled(current) && visit === cloud.generation()
            ? withCloudRows(current, merged)
            : current;
    }

    return {
        desktopResults,
        archive(body: object) {
            const { id } = isRecord(body) ? body : {};
            if (typeof id !== "string" || cloud.owns(id)) throw new Error("当前入口无法归档此会话");
            return board.request("/api/archive", body);
        },
        receipts: () => board.request("/api/archive-batches"),
        accountScope: board.accountScope,
        cloudEnabled,
        snapshot: (): TaskSidebarSnapshot => board.snapshot(),
        subscribe(
            accept: (snapshot: TaskSidebarSnapshot, cloudPending?: boolean) => void,
            visible: () => boolean,
        ) {
            let generation = 0;
            let displayed: TaskSidebarSnapshot | undefined;
            let displayedVisit: string | undefined;
            let latest: BaseSnapshot | undefined;
            const publish = (
                snapshot: TaskSidebarSnapshot,
                visit?: string,
                cloudPending = false,
            ) => {
                displayed = snapshot;
                displayedVisit = visit;
                accept(snapshot, cloudPending);
            };
            const update = (snapshot: BaseSnapshot) => {
                latest = snapshot;
                const request = ++generation;
                const available = () => enabled(snapshot) && visible();
                if (!available()) {
                    publish(snapshot, undefined, enabled(snapshot));
                    return;
                }
                const visit = cloud.generation();
                const retained = visit && visit === displayedVisit ? displayed : undefined;
                publish(withCloudRows(snapshot, retained), visit, !!visit && !retained);
                void read(snapshot).then(
                    (merged) => {
                        if (request === generation && available()) publish(merged, visit);
                    },
                    () => {
                        if (request === generation && available()) publish(board.snapshot());
                    },
                );
            };
            const stop = board.subscribe(update);
            const stopCloud = cloud.subscribe(() => {
                if (latest && enabled(latest) && visible()) update(latest);
            });
            return () => {
                generation++;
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
            if (!edit || typeof id !== "string") throw new Error("缺少会话状态");
            return cloud.owns(id)
                ? cloud.edit(board.snapshot(), edit)
                : board.request("/api/state", edit);
        },
    };
}
