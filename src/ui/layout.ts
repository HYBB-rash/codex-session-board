import { columnText } from "../i18n/columns";
import { onLocale } from "../i18n/core";
import { localizedError } from "../i18n/diagnostics.js";
import { feedbackText } from "../i18n/feedback.js";
import { createColumnViewport } from "./column-viewport";
import { type BoardFrame, focusedCard, sameVisit } from "./reading-order";
import { cardSelector } from "./session";
import { boardMotion } from "./session-motion";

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
    if (!element) throw localizedError(() => feedbackText("missing", { id: selector }));
    return element;
}

function visibleTarget(cards: HTMLElement, bounds: DOMRect) {
    for (const card of [focusedCard(cards), cards.querySelector<HTMLElement>(".card:hover")]) {
        if (!card) continue;
        const rect = card.getBoundingClientRect();
        if (rect.top < bounds.bottom && rect.bottom > bounds.top) return card;
    }
    return;
}

function captureScroll(cards: HTMLElement) {
    if (!cards.getClientRects().length) return () => {};
    const top = cards.scrollTop;
    const bounds = cards.getBoundingClientRect();
    const anchor =
        top > 0
            ? (visibleTarget(cards, bounds) ??
              [...cards.querySelectorAll<HTMLElement>(".card")].find(
                  (card) => card.getBoundingClientRect().bottom > bounds.top,
              ))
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

function reviewNeighbor(card: Element, action: string) {
    const after = card.nextElementSibling;
    const before = card.previousElementSibling;
    const previous = before?.matches(".running-fold") ? before.previousElementSibling : before;
    return () => {
        const following = after?.matches(".running-fold") ? before?.nextElementSibling : after;
        if (following?.isConnected && following.matches(".card"))
            return (
                following.querySelector<HTMLElement>(`[data-action="${action}"]:enabled`) ??
                following.querySelector<HTMLElement>(".card-title:enabled")
            );
        if (previous?.isConnected)
            return previous.querySelector<HTMLElement>(".card-title:enabled");
        return;
    };
}

function captureCardFocus(
    root: ShadowRoot | Document,
    fallback: () => HTMLElement,
    frame: BoardFrame,
    moving: WeakSet<Element>,
) {
    const active = root.activeElement;
    if (!(active instanceof HTMLElement)) return;
    const card = active.closest(".card");
    if (!card) return;
    const id = card.getAttribute("data-id") ?? "";
    const same = sameVisit(frame, id);
    const fromPaper = active.closest(".sticky-paper");
    const state = card.closest(".column")?.getAttribute("data-state");
    const action =
        active.getAttribute("data-action") ||
        (active.closest(".project-tag") ? "project" : "preview");
    const archiving =
        action === "archive" &&
        frame.model.archiveChanges.get(frame.prior.get(id)?.key ?? "")?.archived;
    const neighbor = archiving || moving.has(active) ? reviewNeighbor(card, action) : undefined;
    return (cards: HTMLElement[], columns: HTMLElement[]) => {
        if (same && card.contains(root.activeElement) && !isDisabled(active)) return;
        const current = same
            ? cards.find((item) => item.getAttribute("data-id") === id)
            : undefined;
        const selector =
            action === "project" ? ".project-tag summary" : `[data-action="${action}"]`;
        const target = neighbor ? neighbor() : current?.querySelector<HTMLElement>(selector);
        const previousColumn = columns.find(
            (column) => column.getAttribute("data-state") === state,
        );
        const control = previousColumn?.querySelector<HTMLElement>(".column-sort");
        const title = fromPaper && current?.querySelector<HTMLElement>(".card-title:enabled");
        const next = [target, title, control].find((item) => item && !isDisabled(item));
        (next ?? fallback()).focus({ preventScroll: true });
    };
}

function captureExpanded(cards: HTMLElement[], frame: BoardFrame) {
    const expanded = new Map(
        cards
            .filter((card) => sameVisit(frame, card.getAttribute("data-id") ?? ""))
            .map((card) => [
                card.getAttribute("data-id"),
                {
                    project: card.querySelector<HTMLDetailsElement>("details.project-tag")?.open,
                    note: Boolean(card.querySelector(".note-details[open]")),
                },
            ]),
    );
    return (cards: HTMLElement[]) => {
        for (const card of cards) {
            const previous = expanded.get(card.getAttribute("data-id"));
            if (!previous) continue;
            const project = card.querySelector<HTMLDetailsElement>("details.project-tag");
            if (project) project.open = previous.project === true;
            const note = card.querySelector<HTMLDetailsElement>(".note-details");
            if (note) {
                note.open = previous.note;
                if (note.open) note.classList.add("expandable");
            }
        }
    };
}

export function createBoardLayout(
    { viewport, unplaced, jump, filters }: BoardElements,
    moving: WeakSet<Element>,
    signal: AbortSignal,
) {
    viewport.tabIndex = 0;
    const root = viewport.getRootNode() as ShadowRoot | Document;
    const index = requiredElement(unplaced, ".session-index");
    const unplacedCards = requiredElement(index, ".cards");
    const unplacedSummary = requiredElement(unplaced, "summary");
    const columns = () => [...viewport.querySelectorAll<HTMLElement>(".column")];
    const cards = () => [
        ...viewport.querySelectorAll<HTMLElement>(".card"),
        ...unplacedCards.querySelectorAll<HTMLElement>(".card"),
    ];
    const trackScroll = trackColumnScroll();
    const horizontal = createColumnViewport(viewport);
    const motion = boardMotion();
    const columnCards = (column: HTMLElement) => requiredElement(column, ".cards");
    const fallback = () =>
        unplaced.hidden ? requiredElement(filters, "#project-filter") : unplacedSummary;
    let count = 0;
    function updateCount() {
        unplacedSummary.textContent = columnText("unplacedCount", { count });
    }
    onLocale(updateCount, signal);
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

    function update(frame: BoardFrame, render: () => void, resetState?: string | null) {
        const { model } = frame;
        const previous = cards();
        const settle = motion(frame, previous);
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
        const restoreUnplacedScroll = captureScroll(index);
        const restoreFocus = captureCardFocus(root, fallback, frame, moving);
        const restoreExpanded = captureExpanded(previous, frame);
        count = model.unplaced.length + model.summaryCount;
        unplaced.hidden = !count;
        updateCount();
        revealUnplacedSearch(model.searching);
        const focusedSort = viewport.querySelector<HTMLButtonElement>(".column-sort:focus");
        const focusedFold = viewport.querySelector(".running-fold:focus");
        render();
        horizontal.update(model.hiddenColumn);
        if (focusedSort?.isConnected && document.activeElement === document.body)
            focusedSort.focus({ preventScroll: true });
        if (focusedFold && !focusedFold.isConnected && document.activeElement === document.body) {
            const last = viewport.querySelector<HTMLElement>(
                "#column-in_progress .card:last-child .card-title:enabled",
            );
            const sort = viewport.querySelector<HTMLElement>(
                "#column-in_progress .column-sort:enabled",
            );
            (last ?? sort ?? fallback()).focus({ preventScroll: true });
        }
        restoreUnplacedScroll(index);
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
        settle?.(nextCards);
    }
    return {
        update,
        unplacedCards,
        jump,
        jumpTo: horizontal.jumpTo,
        revealMatches: horizontal.revealMatches,
        dispose: horizontal.dispose,
    };
}
