import { type DesktopConnection, isThreadId } from "../../extensions/desktop/connection.js";
import type { BoardService } from "../../extensions/service.js";

const sideChatNotification = /^(turn\/(started|completed)|thread\/status\/changed)$/;
const directoryNotification =
    /^(project\/changed|thread\/(archived|unarchived|started|name\/updated|closed|settings\/updated))$/;
const replyNotification =
    /^(turn\/completed|thread\/(reverted|archived|unarchived)|codex\/event\/thread_rolled_back)$/;
const executionNotification =
    /^(serverRequest\/resolved|thread\/readState\/changed|item\/completed|thread\/realtime\/closed)$/;
type NativeNotification = NonNullable<ReturnType<DesktopConnection["receive"]>>;
type Observer = Pick<
    BoardService,
    | "taskChanged"
    | "notice"
    | "replyNotice"
    | "reconcile"
    | "directoryChanged"
    | "sideIndicatorChanged"
>;

export function observeBoardChanges(
    board: Observer,
    signal: AbortSignal,
    failure: (error: unknown) => void,
) {
    signal.throwIfAborted();
    let timer: ReturnType<typeof setTimeout> | undefined;
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    function collect(tick = false) {
        if (signal.aborted) return;
        void board.reconcile(tick).catch((error: unknown) => {
            if (!signal.aborted) failure(error);
        });
    }
    function wake() {
        timer ??= setTimeout(() => {
            timer = undefined;
            collect();
        }, 60);
    }
    function changed({ hostId: host, method, params }: NativeNotification) {
        if (signal.aborted || typeof method !== "string") return;
        if (method === "fs/changed") {
            if (
                typeof params?.watchId === "string" &&
                Array.isArray(params.changedPaths) &&
                board.taskChanged(host, params.watchId, params.changedPaths)
            )
                wake();
            return;
        }
        changedThread(host, method, params?.threadId ?? params?.thread?.id);
    }
    function changedThread(host: NativeNotification["hostId"], method: string, id?: string) {
        if (directoryNotification.test(method)) {
            board.directoryChanged(host);
            wake();
        }
        if (!isThreadId(id)) return;
        const sideChat = sideChatNotification.test(method);
        const reply = replyNotification.test(method);
        if (reply) board.replyNotice(host, id);
        if (reply || sideChat || executionNotification.test(method)) {
            board.notice(host, id, sideChat);
            wake();
        }
    }
    function sideIndicatorChanged(thread: string) {
        if (!signal.aborted && isThreadId(thread) && board.sideIndicatorChanged(thread)) wake();
    }
    return { changed, sideIndicatorChanged, tick: () => collect(true) };
}
