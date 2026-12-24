import { ref, shallowRef } from "vue";
import type { BoardDependencies } from "./columns";
import { type BoardSession, canChooseSessionState } from "./session";

const stickySelector = 'button[data-action="edit-defer-reason"]';

function leftSticky(button: HTMLElement, start: PointerEvent, event: PointerEvent) {
    const { clientX: x, clientY: y } = event;
    if (Math.hypot(x - start.clientX, y - start.clientY) > 4) return true;
    const root = button.getRootNode();
    return !(
        (root instanceof Document || root instanceof ShadowRoot) &&
        button.contains(root.elementFromPoint(x, y))
    );
}

function guardStickyPress(viewport: HTMLElement, signal: AbortSignal) {
    let press: { button: HTMLButtonElement; start: PointerEvent } | undefined;
    let blocked: number | undefined;

    function begin(event: PointerEvent) {
        blocked = undefined;
        press = undefined;
        if (event.button !== 0 || !(event.target instanceof Element)) return;
        const button = event.target.closest<HTMLButtonElement>(stickySelector);
        if (!button) return;
        press = { button, start: event };
        if (event.isTrusted) button.setPointerCapture(event.pointerId);
    }

    function track(event: PointerEvent) {
        if (!press || event.pointerId !== press.start.pointerId || blocked !== undefined) return;
        if (leftSticky(press.button, press.start, event)) blocked = event.pointerId;
    }

    function finish(event: PointerEvent) {
        if (press?.start.pointerId !== event.pointerId) return;
        if (event.type === "pointerup") track(event);
        press = undefined;
    }

    const options = { signal, capture: true };
    viewport.addEventListener("pointerdown", begin, options);
    viewport.addEventListener("pointermove", track, options);
    viewport.addEventListener("pointerup", finish, options);
    viewport.addEventListener("pointercancel", finish, options);
    viewport.addEventListener(
        "click",
        (event) => {
            if (blocked === undefined || !event.detail) return;
            if (event instanceof PointerEvent && event.pointerId !== blocked) return;
            blocked = undefined;
            event.preventDefault();
            event.stopImmediatePropagation();
        },
        options,
    );

    return () => {
        if (!press) return false;
        blocked = press.start.pointerId;
        return true;
    };
}

function scrollAtPoint(viewport: HTMLElement, point: { x: number; y: number }) {
    const bounds = viewport.getBoundingClientRect();
    if (!(point.y >= bounds.top && point.y <= bounds.bottom)) return;
    if (point.x > bounds.right - 45) viewport.scrollLeft += 12;
    else if (point.x < bounds.left + 45) viewport.scrollLeft -= 12;
    for (const list of viewport.querySelectorAll<HTMLElement>(".cards")) {
        const rect = list.getBoundingClientRect();
        if (point.x < rect.left || point.x > rect.right) continue;
        if (point.y < rect.top + 45) list.scrollTop -= 10;
        else if (point.y > rect.bottom - 45) list.scrollTop += 10;
    }
}

export function createCardDrag(viewport: HTMLElement, dependencies: BoardDependencies) {
    const blockStickyDrag = guardStickyPress(viewport, dependencies.signal);
    const dragged = shallowRef<BoardSession | null>(null);
    const destination = ref<string | null>(null);
    let dragPoint: { x: number; y: number } | null = null;
    let frame = 0;
    let suppressClickUntil = 0;

    function track(event: DragEvent) {
        if (dragged.value) dragPoint = { x: event.clientX, y: event.clientY };
    }

    function scroll() {
        if (!dragged.value) return;
        frame = requestAnimationFrame(scroll);
        if (dragPoint) scrollAtPoint(viewport, dragPoint);
    }

    function leaveBoard(event: DragEvent) {
        if (!(event.relatedTarget instanceof Node && viewport.contains(event.relatedTarget)))
            dragPoint = null;
    }

    function cancel() {
        if (!dragged.value) return;
        end();
        dependencies.refresh();
    }

    function end() {
        if (!dragged.value) return;
        suppressClickUntil = performance.now() + 400;
        dragged.value = null;
        destination.value = null;
        dragPoint = null;
        cancelAnimationFrame(frame);
        dependencies.announce("");
    }

    function start(session: BoardSession, event: DragEvent) {
        if (
            blockStickyDrag() ||
            !dependencies.actions(session).canAdjust ||
            !dependencies.currentMove(session) ||
            dependencies.editorOpen() ||
            (event.target as Element).closest(
                `.card-actions, .session-link-icon, ${stickySelector}`,
            ) ||
            !event.dataTransfer
        ) {
            event.preventDefault();
            return;
        }
        dragged.value = { ...session };
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", session.id);
        track(event);
        frame = requestAnimationFrame(scroll);
        dependencies.announce("拖到目标状态列后松开鼠标。");
    }

    function over(state: string, event: DragEvent) {
        if (!dragged.value || !event.dataTransfer) return;
        event.preventDefault();
        const session = dragged.value;
        const accepts =
            dependencies.currentMove(session) &&
            canChooseSessionState(session, state) &&
            session.state !== state;
        destination.value = accepts ? state : null;
        event.dataTransfer.dropEffect = accepts ? "move" : "none";
    }

    function leave(state: string, event: DragEvent) {
        if (
            destination.value === state &&
            !(event.currentTarget as Element).contains(event.relatedTarget as Node | null)
        )
            destination.value = null;
    }

    function drop(state: string, event: DragEvent) {
        const session = dragged.value;
        if (!session) return;
        event.preventDefault();
        end();
        if (
            !dependencies.actions(session).canAdjust ||
            !dependencies.currentMove(session) ||
            !canChooseSessionState(session, state)
        ) {
            dependencies.announce("当前不能移入此状态列。", true);
            dependencies.refresh();
            return;
        }
        if (state === "deferred" && session.state !== state) {
            dependencies.edit(session, state);
            return;
        }
        if (session.state === state) {
            dependencies.announce("状态未改变。");
            dependencies.refresh();
            return;
        }
        dependencies.move(session, state);
    }

    return {
        track,
        get source() {
            return dragged.value;
        },
        get target() {
            return destination.value;
        },
        get suppressesClick() {
            return !!dragged.value || performance.now() < suppressClickUntil;
        },
        start,
        over,
        leave,
        drop,
        leaveBoard,
        cancel,
    };
}
