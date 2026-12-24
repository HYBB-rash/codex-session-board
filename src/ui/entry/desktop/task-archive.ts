import { computed, nextTick, onBeforeUnmount, type ShallowRef, shallowRef, watch } from "vue";
import type { TaskSidebarBoard } from "../../../runtime/board/task-sidebar";
import { attemptKey } from "../../archive/attempts";
import { createArchiveActions } from "../../archive/controls";
import type { BoardSnapshot } from "../../controller";
import type { BoardSession } from "../../session";
import { matchesSession, type SessionChanges } from "../../session-changes";

interface SidebarPorts {
    board: TaskSidebarBoard;
    changes: SessionChanges;
    model: ShallowRef<ReturnType<TaskSidebarBoard["snapshot"]> | undefined>;
    snapshot(): BoardSnapshot;
    active(): boolean;
    dragging(): boolean;
}

function credentialIssue(card: BoardSession) {
    if (card.archiveRestorePending) return "恢复操作待核对";
    if (card.cloudSource && card.archivePending) return card.archiveMessage ?? "归档结果待核对";
    if (card.archiveReason) return card.archiveReason;
    if (card.readOnly !== false) return "此会话当前只读";
    if (card.cloudSource)
        return card.cloudArchiveTurn && card.accessId && card.sectionVersion && card.canArchive
            ? undefined
            : "等待核实云端归档凭据";
    if (!card.accessId || !card.sectionVersion) return "等待核实归档目标";
    if (!card.canArchive) return "请刷新后核对会话访问权限";
    return;
}

export function useTaskArchive(ports: SidebarPorts) {
    const { board, model, changes } = ports;
    const failure = shallowRef<{ card: BoardSession; text: string }>();
    const message = computed(() => {
        const current = failure.value;
        return current &&
            ports.active() &&
            ports
                .snapshot()
                .sessions.some((row) => !row.archived && matchesSession(current.card, row))
            ? current.text
            : "";
    });
    let timeout: number | undefined;
    let disposed = false;
    function announce(text: string, error?: boolean, card?: BoardSession) {
        if (!error || !card || disposed || !ports.active()) return;
        failure.value = { card, text };
        window.clearTimeout(timeout);
        timeout = window.setTimeout(() => {
            failure.value = undefined;
        }, 5000);
    }
    onBeforeUnmount(() => {
        disposed = true;
        window.clearTimeout(timeout);
    });
    async function request(path: string, body?: object) {
        if (path === "/api/archive" && body && "id" in body) {
            const card = ports
                .snapshot()
                .sessions.find((row) => row.id === body.id && !row.archived);
            if (!card) throw new Error("当前会话已失效");
            return board.archive(body, card);
        }
        if (path === "/api/archive-batches") return board.receipts();
        throw new Error("侧栏不支持此操作");
    }
    const actions = createArchiveActions({
        changes,
        snapshot: ports.snapshot,
        announce,
        request,
        windowRequest: request,
        ...(board.desktopResults && { desktopResults: board.desktopResults }),
        busy: () => !ports.active() || ports.dragging(),
        dragActive: ports.dragging,
        editorOpen: () => false,
        render() {},
        invalidateSnapshot() {},
        async load() {
            const before = model.value;
            if (disposed || !before || before.accountScope !== board.accountScope()) return;
            const next = await board.refresh().catch(() => undefined);
            if (
                !disposed &&
                next &&
                model.value === before &&
                next.accountScope === before.accountScope
            )
                model.value = next;
        },
    });
    if (board.desktopResults)
        watch(
            () => board.desktopResults?.active.value?.entries.value,
            () => {
                if (model.value && ports.active()) actions.update(true);
            },
        );
    function status(card: BoardSession) {
        const { progress, canSubmit, archiveMessage } = actions.cardActions(card);
        const blocked =
            archiveMessage ||
            progress ||
            credentialIssue(card) ||
            (!canSubmit ? "当前有其他操作正在处理" : undefined);
        return { progress, blocked };
    }
    const gestures = archiveGestures(
        async (card) => {
            if (disposed || board.accountScope() !== card.accountScope) return;
            failure.value = undefined;
            const current = ports
                .snapshot()
                .sessions.find((row) => !row.archived && matchesSession(card, row));
            if (!current) return;
            const { blocked } = status(current);
            if (blocked) return announce(blocked, true, current);
            await actions.submitCard(card);
        },
        (card) => announce("位置已变更，请移开指针后重新选择要归档的会话", true, card),
    );
    return { status, message, update: actions.update, ...gestures };
}

function archiveGestures(
    submit: (card: BoardSession) => Promise<void>,
    reselect: (card: BoardSession) => void,
) {
    let intent: BoardSession | undefined;
    let pressed: BoardSession | undefined;
    let previous: { x: number; y: number; key: string; time: number } | undefined;
    function move(event: PointerEvent) {
        if (!previous || Math.hypot(previous.x - event.clientX, previous.y - event.clientY) <= 6)
            return;
        previous = undefined;
        window.removeEventListener("pointermove", move, true);
    }
    onBeforeUnmount(() => window.removeEventListener("pointermove", move, true));
    function enter(card: BoardSession) {
        intent = card;
    }
    function press(card: BoardSession, event: PointerEvent) {
        move(event);
        pressed = undefined;
        if (event.button !== 0) return;
        if (
            previous &&
            (previous.key !== attemptKey(card) || event.timeStamp - previous.time < 500)
        )
            return;
        const button = event.currentTarget as HTMLElement;
        if (Number(getComputedStyle(button).opacity) > 0) pressed = intent ?? card;
    }
    async function click(card: BoardSession, event: MouseEvent) {
        const button = event.currentTarget as HTMLElement;
        const keyboard = event.detail === 0 && button.matches(":focus-visible");
        const target = keyboard ? (intent ?? card) : pressed;
        pressed = undefined;
        if (
            event.detail > 1 ||
            !button.isConnected ||
            !button.checkVisibility({ visibilityProperty: true, opacityProperty: true })
        )
            return;
        if (!target || !matchesSession(target, card)) return reselect(card);
        if (!keyboard) {
            intent = undefined;
            previous = {
                x: event.clientX,
                y: event.clientY,
                key: attemptKey(target),
                time: event.timeStamp,
            };
            window.addEventListener("pointermove", move, true);
            return submit(target);
        }
        await submitWithKeyboard(button, submit(target));
    }
    function reset() {
        intent = undefined;
        pressed = undefined;
    }
    return { enter, press, click, reset };
}

async function submitWithKeyboard(button: HTMLElement, pending: Promise<void>) {
    const group = button.closest("details");
    const title = button.parentElement?.querySelector<HTMLElement>(".task-title");
    await nextTick();
    if (!button.isConnected && group?.isConnected && document.activeElement === document.body)
        group.querySelector("summary")?.focus({ preventScroll: true });
    await pending;
    if (title?.isConnected && group?.querySelector("summary")?.matches(":focus"))
        title.focus({ preventScroll: true });
}
