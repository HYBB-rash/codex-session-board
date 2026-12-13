import type { BoardModel } from "./columns";
import { cardSelector } from "./session";

export interface BoardElements {
    viewport: HTMLElement;
    unplaced: HTMLDetailsElement;
    jump: HTMLElement;
    filters: HTMLElement;
}

function requiredElement<Element extends HTMLElement = HTMLElement>(
    parent: ParentNode,
    selector: string,
): Element {
    const element = parent.querySelector<Element>(selector);
    if (!element) throw new Error(`缺少看板元素 ${selector}`);
    return element;
}

function captureScroll(cards: HTMLElement) {
    if (!cards.getClientRects().length) return () => {};
    const top = cards.scrollTop;
    const bounds = cards.getBoundingClientRect();
    const anchor =
        top > 0
            ? [...cards.querySelectorAll<HTMLElement>(".card")].find(
                  (card) => card.getBoundingClientRect().bottom > bounds.top,
              )
            : undefined;
    const id = anchor?.getAttribute("data-id");
    const offset = anchor ? anchor.getBoundingClientRect().top - bounds.top : 0;
    return (next: HTMLElement) => {
        next.scrollTop = top;
        if (!id) return;
        const anchor = next.querySelector(cardSelector(id));
        if (anchor)
            next.scrollTop +=
                anchor.getBoundingClientRect().top - next.getBoundingClientRect().top - offset;
    };
}

function collectRecovering(
    cards: HTMLElement,
    recovering: ReadonlySet<string>,
    missing: Set<string>,
) {
    if (!recovering.size || (!cards.scrollTop && !missing.size)) return;
    for (const card of cards.querySelectorAll(".card[data-id]")) {
        const id = card.getAttribute("data-id");
        if (id && recovering.has(id)) missing.add(id);
    }
}

function trackColumnScroll() {
    const pending = new WeakMap<
        HTMLElement,
        {
            restore: ReturnType<typeof captureScroll>;
            applied: number;
            missing: Set<string>;
        }
    >();
    return (cards: HTMLElement, recovering: ReadonlySet<string>, reset: boolean) => {
        if (reset) {
            pending.delete(cards);
            return undefined;
        }
        const prior = pending.get(cards);
        const retained =
            prior && (prior.applied === cards.scrollTop || !cards.getClientRects().length);
        const restore = retained ? prior.restore : captureScroll(cards);
        const missing = retained ? prior.missing : new Set<string>();
        collectRecovering(cards, recovering, missing);
        return (next: HTMLElement) => {
            restore(next);
            if ([...missing].some((id) => recovering.has(id)))
                pending.set(next, { restore, applied: next.scrollTop, missing });
            else pending.delete(next);
        };
    };
}

function isDisabled(element: HTMLElement | undefined) {
    return element instanceof HTMLButtonElement && element.disabled;
}

function captureCardFocus(root: ShadowRoot | Document, fallback: () => HTMLElement) {
    const active = root.activeElement;
    if (!(active instanceof HTMLElement)) return;
    const card = active.closest(".card");
    if (!card) return;
    const id = card.getAttribute("data-id");
    const state = card.closest(".column")?.getAttribute("data-state");
    const action =
        active.getAttribute("data-action") ||
        (active.closest(".project-tag") ? "project" : "preview");
    return (cards: HTMLElement[], columns: HTMLElement[]) => {
        if (active === root.activeElement && !isDisabled(active)) return;
        const card = cards.find((item) => item.getAttribute("data-id") === id);
        const selector =
            action === "project" ? ".project-tag summary" : `[data-action="${action}"]`;
        const target = card?.querySelector<HTMLElement>(selector);
        const previousColumn = columns.find(
            (column) => column.getAttribute("data-state") === state,
        );
        const control = previousColumn?.querySelector<HTMLElement>(".column-sort,.todo-create");
        const next = target && !isDisabled(target) ? target : control;
        (next && !isDisabled(next) ? next : fallback()).focus({ preventScroll: true });
    };
}

function captureExpanded(cards: HTMLElement[]) {
    const expanded = new Map(
        cards.map((card) => [
            card.getAttribute("data-id"),
            {
                project: requiredElement<HTMLDetailsElement>(card, ".project-tag").open,
                note: Boolean(card.querySelector(".note-details[open]")),
            },
        ]),
    );
    return (cards: HTMLElement[]) => {
        for (const card of cards) {
            const previous = expanded.get(card.getAttribute("data-id"));
            if (!previous) continue;
            requiredElement<HTMLDetailsElement>(card, ".project-tag").open = previous.project;
            const note = card.querySelector<HTMLDetailsElement>(".note-details");
            if (note) {
                note.open = previous.note;
                if (note.open) note.classList.add("expandable");
            }
        }
    };
}

function captureTodoHandoffs(viewport: HTMLElement, handoffs: Record<string, string>) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return [];
    return [...viewport.querySelectorAll<HTMLElement>("#column-todo .todo-card")].flatMap(
        (card) => {
            const session = handoffs[card.getAttribute("data-id") ?? ""];
            if (!session) return [];
            const origin = card.getBoundingClientRect();
            if (origin.bottom <= 0 || origin.top >= window.innerHeight) return [];
            return [{ session, origin, copy: card.cloneNode(true) as HTMLElement }];
        },
    );
}

function showTodoHandoff(
    viewport: HTMLElement,
    { session, origin, copy }: ReturnType<typeof captureTodoHandoffs>[number],
) {
    const destination = viewport.querySelector<HTMLElement>(
        `.column:not(.todo) ${cardSelector(session)}`,
    );
    const board = viewport.closest(".board-page");
    if (!board || !destination) return;
    const end = destination.getBoundingClientRect();
    copy.classList.add("todo-handoff-ghost");
    copy.setAttribute("aria-hidden", "true");
    copy.removeAttribute("data-todo-id");
    copy.removeAttribute("data-id");
    copy.inert = true;
    Object.assign(copy.style, {
        left: `${origin.left}px`,
        top: `${origin.top}px`,
        width: `${origin.width}px`,
        height: `${origin.height}px`,
    });
    board.append(copy);
    const motion = copy.animate(
        [
            { opacity: 1 },
            {
                opacity: 0,
                transform: `translate(${end.left - origin.left}px, ${end.top - origin.top}px)`,
            },
        ],
        { duration: 360, easing: "cubic-bezier(.2,.75,.25,1)" },
    );
    destination.animate([{ opacity: 0 }, { opacity: 1 }], {
        delay: 180,
        duration: 180,
        fill: "backwards",
    });
    void motion.finished.then(
        () => copy.remove(),
        () => copy.remove(),
    );
}

export function createBoardLayout({ viewport, unplaced, jump, filters }: BoardElements) {
    viewport.tabIndex = 0;
    const root = viewport.getRootNode() as ShadowRoot | Document;
    const unplacedCards = requiredElement(unplaced, ".cards");
    const unplacedSummary = requiredElement(unplaced, "summary");
    const columns = () => [...viewport.querySelectorAll<HTMLElement>(".column")];
    const cards = () => [
        ...viewport.querySelectorAll<HTMLElement>(".card"),
        ...unplacedCards.querySelectorAll<HTMLElement>(".card"),
    ];
    const trackScroll = trackColumnScroll();
    const columnCards = (column: HTMLElement) => requiredElement(column, ".cards");
    const fallback = () =>
        unplaced.hidden ? requiredElement(filters, "#host-filter") : unplacedSummary;
    let unplacedBeforeSearch: boolean | undefined;

    function revealUnplacedSearch(searching: boolean) {
        if (searching && unplacedBeforeSearch === undefined) {
            unplacedBeforeSearch = unplaced.open;
            unplaced.open = true;
        } else if (!searching && unplacedBeforeSearch !== undefined) {
            unplaced.open = unplacedBeforeSearch;
            unplacedBeforeSearch = undefined;
        }
    }

    function jumpTo(state: string) {
        const column = requiredElement(viewport, `#column-${CSS.escape(state)}`);
        const board = requiredElement(viewport, ".board");
        viewport.scrollTo({ left: column.offsetLeft - board.offsetLeft, behavior: "smooth" });
    }

    function update(model: BoardModel, render: () => void, resetState?: string | null) {
        const scroll = new Map(
            columns().map((column) => {
                const state = column.getAttribute("data-state");
                return [
                    state,
                    trackScroll(
                        columnCards(column),
                        model.recovering,
                        (state ?? undefined) === resetState,
                    ),
                ];
            }),
        );
        const restoreUnplacedScroll = captureScroll(unplacedCards);
        const restoreFocus = captureCardFocus(root, fallback);
        const restoreExpanded = captureExpanded(cards());
        const handoffs = captureTodoHandoffs(viewport, model.todo?.handoffs ?? {});
        unplaced.hidden = !model.unplaced.length;
        unplacedSummary.textContent = `未归列会话 ${model.unplaced.length}`;
        revealUnplacedSearch(model.searching);
        const focusedSort = viewport.querySelector<HTMLButtonElement>(".column-sort:focus");
        render();
        if (focusedSort?.isConnected && document.activeElement === document.body)
            focusedSort.focus({ preventScroll: true });
        restoreUnplacedScroll(unplacedCards);
        const nextColumns = columns();
        const nextCards = cards();
        restoreExpanded(nextCards);
        restoreFocus?.(nextCards, nextColumns);
        for (const column of nextColumns) {
            const restore = scroll.get(column.getAttribute("data-state"));
            const section = columnCards(column);
            if (restore) restore(section);
            else section.scrollTop = 0;
        }
        for (const handoff of handoffs) showTodoHandoff(viewport, handoff);
    }
    return { update, unplacedCards, jump, jumpTo };
}
