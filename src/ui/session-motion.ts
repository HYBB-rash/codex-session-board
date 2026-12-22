import { attemptKey } from "./archive/attempts";
import type { BoardModel } from "./columns";

const easing = "cubic-bezier(.22,.8,.25,1)";
const moving = new WeakMap<HTMLElement, Animation>();
type Order = ReturnType<typeof order>;
type Departure = {
    key: string;
    list: HTMLElement;
    followTail: boolean;
    dismiss: (() => void) | undefined;
};

export function motionEnabled() {
    return !matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function settleRow(row: HTMLElement, from: DOMRect | undefined) {
    const box = row.getBoundingClientRect();
    if (!box.height || box.bottom <= 0 || box.top >= innerHeight) return;
    const dx = from ? from.left - box.left : 0;
    const dy = from ? from.top - box.top : 0;
    if (from && Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    const origin =
        !from || Math.abs(dx) > box.width / 2
            ? { opacity: 0.25, translate: `${Math.sign(dx) * 24}px 6px`, scale: "0.985" }
            : { translate: `${dx}px ${Math.max(-box.height * 2, Math.min(box.height * 2, dy))}px` };
    moving.get(row)?.cancel();
    const animation = row.animate([origin, { translate: "0px 0px", opacity: 1, scale: "1" }], {
        id: "session-settle",
        duration: 240,
        easing,
    });
    moving.set(row, animation);
}

function order(model: BoardModel) {
    const rows = new Map<string, { key: string; state: string | null; index: number }>();
    const visible = model.columns.filter(({ state }) => state !== model.hiddenColumn);
    for (const { sessions } of [...visible, { sessions: model.unplaced }])
        sessions.forEach((session, index) => {
            rows.set(session.id, { key: attemptKey(session), state: session.state, index });
        });
    return rows;
}

function reordered(previous: Order, current: Order) {
    let changed = false;
    if (current.size !== previous.size) return false;
    for (const [id, row] of current) {
        const prior = previous.get(id);
        if (prior?.key !== row.key) return false;
        if (prior.state !== row.state || prior.index !== row.index) changed = true;
    }
    return changed;
}

function archiveFeedback(card: HTMLElement, box: DOMRect) {
    const list = card.parentElement;
    const page = card.closest(".board-page");
    if (!list || !page || !box.height) return;
    const bounds = list.getBoundingClientRect();
    if (box.bottom <= bounds.top || box.top >= bounds.bottom) return;
    const echo = document.createElement("div");
    echo.inert = true;
    echo.ariaHidden = "true";
    echo.className = "archive-departure";
    Object.assign(echo.style, {
        left: `${box.left}px`,
        top: `${box.top}px`,
        width: `${box.width}px`,
        height: `${box.height}px`,
        clipPath: `inset(${Math.max(0, bounds.top - box.top)}px 0 ${Math.max(0, box.bottom - bounds.bottom)}px 0)`,
    });
    page.append(echo);
    const animation = echo.animate(
        [
            { opacity: 1, scale: "1", translate: "0 0" },
            { opacity: 0.88, scale: ".98", translate: "0 -1px", offset: 0.3 },
            { opacity: 0, scale: ".93", translate: "0 -8px" },
        ],
        { id: "session-archive", duration: 205, easing: "ease-out" },
    );
    const remove = () => echo.remove();
    animation.onfinish = animation.oncancel = remove;
    return remove;
}

function atBottom(list: HTMLElement) {
    return list.scrollHeight - list.clientHeight - list.scrollTop < 2;
}

function rememberArchive(
    card: HTMLElement,
    key: string,
    animate: boolean,
    box: DOMRect,
): Departure | undefined {
    const list = card.parentElement;
    if (!list) return;
    return {
        list,
        key,
        followTail: list.scrollTop > 0 && atBottom(list) && card === list.lastElementChild,
        dismiss: animate ? archiveFeedback(card, box) : undefined,
    };
}

const cardId = (card: HTMLElement) => card.getAttribute("data-id") ?? "";

function returningTails(
    leaving: Map<string, Departure>,
    next: Order,
    pending: BoardModel["archiveChanges"],
) {
    const returning = new Map<string, HTMLElement | undefined>();
    for (const [id, item] of leaving) {
        const returned = next.get(id)?.key === item.key;
        if (!returned && pending.has(item.key)) continue;
        leaving.delete(id);
        if (!returned) continue;
        item.dismiss?.();
        returning.set(id, item.followTail && atBottom(item.list) ? item.list : undefined);
    }
    return returning;
}

function restoreTails(returning: ReturnType<typeof returningTails>) {
    for (const [id, list] of returning)
        if (list && list.lastElementChild?.getAttribute("data-id") === id)
            list.scrollTop = list.scrollHeight;
}

function measureCards(
    cards: HTMLElement[],
    prior: Order,
    removed: Set<string>,
    leaving: Map<string, Departure>,
    animate: boolean,
) {
    const positions = new Map<string, DOMRect>();
    for (const card of cards) {
        const id = cardId(card);
        const row = prior.get(id);
        if (!row) continue;
        const box = card.getBoundingClientRect();
        positions.set(row.key, box);
        if (!removed.has(row.key)) continue;
        const departure = rememberArchive(card, row.key, animate, box);
        if (departure) leaving.set(id, departure);
    }
    for (const card of cards) moving.get(card)?.cancel();
    return positions;
}

function changedArchives(prior: Order, next: Order, pending: BoardModel["archiveChanges"]) {
    const removed = new Set<string>();
    let restoring = false;
    if (!pending.size) return { removed, restoring };
    for (const [id, row] of prior)
        if (!next.has(id) && pending.get(row.key)?.archived) removed.add(row.key);
    for (const [id, row] of next)
        if (!prior.has(id) && pending.get(row.key)?.archived === false) restoring = true;
    return { removed, restoring };
}

export function boardMotion() {
    let previous: Order | undefined;
    const leaving = new Map<string, Departure>();
    return (model: BoardModel, cards: HTMLElement[]) => {
        const prior = previous;
        const next = order(model);
        previous = next;
        if (!prior) return;
        const returning = returningTails(leaving, next, model.archiveChanges);
        const { removed, restoring } = changedArchives(prior, next, model.archiveChanges);
        if (!removed.size && !restoring && !returning.size && !reordered(prior, next)) return;
        const animate = motionEnabled() && !model.searching;
        const positions = measureCards(cards, prior, removed, leaving, animate);
        return (updated: HTMLElement[]) => {
            restoreTails(returning);
            if (!animate) return;
            for (const card of updated) {
                const row = next.get(cardId(card));
                if (row) settleRow(card, positions.get(row.key));
            }
        };
    };
}
