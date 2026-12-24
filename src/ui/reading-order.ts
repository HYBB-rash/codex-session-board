import { attemptKey } from "./archive/attempts";
import type { BoardDependencies, BoardModel } from "./columns";

export type Order = Map<string, { key: string; state: string | null; index: number }>;
export interface BoardFrame {
    model: BoardModel;
    prior: Order;
    next: Order;
}

export function sameVisit({ prior, next }: BoardFrame, id: string) {
    const previous = prior.get(id);
    return previous !== undefined && previous.key === next.get(id)?.key;
}

function order(model: BoardModel) {
    const rows: Order = new Map();
    const visible = model.columns.filter(({ state }) => state !== model.hiddenColumn);
    for (const { sessions } of [...visible, { sessions: model.unplaced }])
        sessions.forEach((session, index) => {
            rows.set(session.id, { key: attemptKey(session), state: session.state, index });
        });
    return rows;
}

export function focusedCard(list: Element) {
    const root = list.getRootNode() as ShadowRoot | Document;
    const card = root.activeElement?.closest<HTMLElement>(".card");
    return card && list.contains(card) ? card : undefined;
}

function reading(list: Element) {
    const root = list.getRootNode() as ShadowRoot | Document;
    return list.isConnected && (list.contains(root.activeElement) || list.matches(":hover"));
}

function retainVisible(column: BoardModel["columns"][number], list: Element, frame: BoardFrame) {
    const rows = new Map(column.sessions.map((row) => [row.id, row]));
    const sessions = [];
    const bottom = list.getBoundingClientRect().bottom;
    for (const card of list.children) {
        if (card.getBoundingClientRect().top >= bottom) break;
        const id = card.getAttribute("data-id") ?? "";
        const row = rows.get(id);
        if (!row || !sameVisit(frame, id)) continue;
        sessions.push(row);
        rows.delete(id);
    }
    if (sessions.every((row, i) => row === column.sessions[i])) return column;
    for (const row of rows.values()) sessions.push(row);
    sessions.forEach((row, index) => {
        const current = frame.next.get(row.id);
        if (current) current.index = index;
    });
    return { ...column, sessions };
}

export function createReadingOrder(viewport: HTMLElement, { signal, refresh }: BoardDependencies) {
    let previous: Order = new Map();
    const held = new Set<Element>();
    function release() {
        if (!held.size) return;
        queueMicrotask(() => {
            if (!signal.aborted && [...held].some((list) => !reading(list))) refresh();
        });
    }
    viewport.addEventListener("focusout", release, { signal });
    viewport.addEventListener("pointerout", release, { signal });
    return (model: BoardModel, resetState?: string | null): BoardFrame => {
        const frame = { model, prior: previous, next: order(model) };
        previous = frame.next;
        held.clear();
        const columns = model.columns.map((column) => {
            if (column.state === resetState || column.state === model.hiddenColumn) return column;
            const list = viewport.querySelector(`#column-${CSS.escape(column.state)} .cards`);
            const stack = column.state === "in_progress" && model.runningFold;
            if (!list || (list.scrollTop > 0 && !stack) || !reading(list)) return column;
            const visible = retainVisible(column, list, frame);
            if (visible !== column) held.add(list);
            return visible;
        });
        if (held.size) model.columns = columns;
        return frame;
    };
}
