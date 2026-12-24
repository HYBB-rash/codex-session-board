import { nextTick, onBeforeUnmount, type ShallowRef, watch } from "vue";
import type { LiveText } from "../../../i18n/core";
import { localizedError } from "../../../i18n/diagnostics";
import { sidebarArchive } from "../../../i18n/sidebar-archive";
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
    feedback(card: BoardSession, message: LiveText): void;
}

function reason(issue: keyof typeof sidebarArchive.catalog) {
    return () => sidebarArchive(issue);
}

function credentialIssue(card: BoardSession): LiveText | undefined {
    if (card.archiveRestorePending) return reason("restoring");
    if (card.cloudSource && card.archivePending) return card.archiveMessage ?? reason("pending");
    if (card.archiveReason) return card.archiveReason;
    if (card.readOnly !== false) return reason("readOnly");
    if (card.cloudSource)
        return card.cloudArchiveTurn && card.accessId && card.sectionVersion && card.canArchive
            ? undefined
            : reason("cloud");
    if (!card.accessId || !card.sectionVersion) return reason("target");
    if (!card.canArchive) return reason("access");
    return;
}

export function useTaskArchive(ports: SidebarPorts) {
    const { board, model, changes } = ports;
    let disposed = false;
    function announce(text: LiveText, error?: boolean, card?: BoardSession) {
        if (error && card && !disposed && ports.active()) ports.feedback(card, text);
    }
    onBeforeUnmount(() => {
        disposed = true;
    });
    async function request(path: string, body?: object) {
        if (path === "/api/archive" && body && "id" in body) {
            const card = ports
                .snapshot()
                .sessions.find((row) => row.id === body.id && !row.archived);
            if (!card) throw localizedError(reason("expired"));
            return board.archive(body, card);
        }
        if (path === "/api/archive-batches") return board.receipts();
        throw localizedError(reason("unsupported"));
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
        const action = actions.cardActions(card);
        const { progressCode, canSubmit, archiveDiagnostic } = action;
        const progress = progressCode ? () => action.progress ?? "" : undefined;
        const blocked =
            archiveDiagnostic ||
            progress ||
            credentialIssue(card) ||
            (!canSubmit ? reason("busy") : undefined);
        return { progressCode, progress, blocked };
    }
    const gestures = archiveGestures(
        async (card) => {
            if (disposed || board.accountScope() !== card.accountScope) return;
            ports.feedback(card, "");
            const current = ports
                .snapshot()
                .sessions.find((row) => !row.archived && matchesSession(card, row));
            if (!current) return;
            const { blocked } = status(current);
            if (blocked) return announce(blocked, true, current);
            await actions.submitCard(card);
        },
        (card) => announce(reason("moved"), true, card),
    );
    return { status, update: actions.update, ...gestures };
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
    function leave(event: PointerEvent) {
        if (event.pointerType === "touch" && !event.buttons) intent = undefined;
        else reset();
    }
    return { enter, leave, move, press, click, reset };
}

async function submitWithKeyboard(button: HTMLElement, pending: Promise<void>) {
    const group = button.closest("details");
    const header = group?.querySelector("summary");
    const row = button.closest("li");
    const title = row?.querySelector<HTMLButtonElement>(".task-title");
    const neighbors = [row?.nextElementSibling, row?.previousElementSibling].map((item) =>
        item?.querySelector<HTMLButtonElement>(".task-title:enabled"),
    );
    await nextTick();
    if (!button.isConnected && header?.isConnected && document.activeElement === document.body)
        header.focus({ preventScroll: true });
    await pending;
    await nextTick();
    if (!group?.open || !header?.matches(":focus")) return;
    const target = title?.isConnected
        ? title
        : neighbors.find((item) => item && group.contains(item) && !item.disabled);
    target?.focus({ preventScroll: true });
}
