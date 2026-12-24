import { motionEnabled } from "./session-motion";

function measure(viewport: HTMLElement) {
    const width = viewport.clientWidth;
    if (!width) return [];
    const edge = viewport.getBoundingClientRect().left;
    return [...viewport.querySelectorAll<HTMLElement>(".column")].map((column) => {
        const rect = column.getBoundingClientRect();
        const left = rect.left - edge;
        const overlap = Math.min(width, left + rect.width) - Math.max(0, left);
        return {
            column,
            state: column.getAttribute("data-state"),
            left: viewport.scrollLeft + left,
            overlap,
            readable: overlap >= Math.min(width, rect.width) - 1,
        };
    });
}

type Column = ReturnType<typeof measure>[number];

function nearest(columns: Column[], anchor: string | null) {
    return (
        columns.find((entry) => entry.state === anchor && entry.readable) ??
        columns.sort((a, b) => b.overlap - a.overlap)[0]
    );
}

function columnNavigation(viewport: HTMLElement) {
    let anchor: string | null = null;

    function align(target: Column | undefined, jump = false) {
        if (!target) return;
        anchor = target.state;
        if (!jump && target.readable) return;
        const behavior = jump && motionEnabled() ? "smooth" : "instant";
        viewport.scrollTo({ left: target.left, behavior });
    }

    function jumpTo(state: string) {
        const target = measure(viewport).find((entry) => entry.state === state);
        align(target, true);
    }

    function revealMatches(state?: string) {
        const matches = measure(viewport).filter(
            (entry) => (!state || entry.state === state) && entry.column.querySelector(".card"),
        );
        align(nearest(matches, anchor));
    }

    function remember() {
        const current = nearest(measure(viewport), anchor);
        if (current) anchor = current.state;
    }

    function restore() {
        const columns = measure(viewport);
        align(columns.find((entry) => entry.state === anchor) ?? nearest(columns, anchor));
    }

    return { jumpTo, revealMatches, remember, restore };
}

export function createColumnViewport(viewport: HTMLElement) {
    const { jumpTo, revealMatches, remember, restore } = columnNavigation(viewport);
    let width = viewport.clientWidth;
    let hidden: string | undefined;

    function update(hiddenColumn: string | undefined) {
        if (hidden === hiddenColumn) return;
        hidden = hiddenColumn;
        restore();
    }

    function scrolled() {
        if (width === viewport.clientWidth) remember();
    }

    const observer = new ResizeObserver(() => {
        if (width === viewport.clientWidth) return;
        width = viewport.clientWidth;
        restore();
    });
    observer.observe(viewport);
    viewport.addEventListener("scrollend", scrolled);

    function dispose() {
        observer.disconnect();
        viewport.removeEventListener("scrollend", scrolled);
    }

    return { jumpTo, revealMatches, update, dispose };
}
