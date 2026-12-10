import type { BoardService } from "../../extensions/service.js";
import { isRecord } from "../../object.js";
import type { BoardSnapshot } from "../../ui/controller.js";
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
    cloud: Pick<CloudBoard, "snapshot" | "subscribe" | "owns" | "open" | "edit">,
) {
    const cloudEnabled = (scope: string) => board.cloudAccount()?.accountScope === scope;
    function enabled(snapshot: BaseSnapshot) {
        return snapshot.taskSidebar && cloudEnabled(snapshot.accountScope);
    }

    function read(snapshot: TaskSidebarSnapshot): Promise<TaskSidebarSnapshot> {
        return cloud.snapshot(snapshot, false, true);
    }

    return {
        accountScope: board.accountScope,
        cloudEnabled,
        snapshot: (): TaskSidebarSnapshot => board.snapshot(),
        subscribe(accept: (snapshot: TaskSidebarSnapshot) => void, visible: () => boolean) {
            let generation = 0;
            let displayedScope: string | undefined;
            let latest: BaseSnapshot | undefined;
            const publish = (snapshot: TaskSidebarSnapshot) => {
                displayedScope = snapshot.accountScope;
                accept(snapshot);
            };
            const update = (snapshot: BaseSnapshot) => {
                latest = snapshot;
                const request = ++generation;
                const available = () => enabled(snapshot) && visible();
                if (!available()) {
                    publish(snapshot);
                    return;
                }
                if (displayedScope !== snapshot.accountScope) publish(snapshot);
                void read(snapshot).then(
                    (merged) => {
                        if (request === generation && available()) publish(merged);
                    },
                    () => {
                        if (request === generation && available()) publish(snapshot);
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
