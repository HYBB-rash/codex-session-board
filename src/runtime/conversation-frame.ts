/// <reference lib="dom" />

const floatingRow = "data-codex-enhancer-conversation-frame";
const floatingTitle = "data-codex-enhancer-conversation-titlebar";
const titlebar = '[data-app-shell-titlebar]:not([data-app-shell-active-page="false"] *)';

function resolveFrame(surface: HTMLElement | null | undefined) {
    if (!surface) return;
    const row = surface.closest<HTMLElement>("[data-app-shell-workspace-row]");
    const shell = row?.closest<HTMLElement>("[data-app-shell-frame]");
    if (!row || !shell || shell === row) return;
    const headers = [...row.querySelectorAll<HTMLElement>(titlebar)].filter((header) =>
        header.checkVisibility({ visibilityProperty: true }),
    );
    const header = headers[0];
    if (headers.length !== 1 || !header || surface.contains(header)) return;
    return { shell, row, header, surface };
}

type Frame = NonNullable<ReturnType<typeof resolveFrame>>;
type Fault = "missing-frame" | "bounds" | "clipped" | "covered";

const tolerance = 2;

function clipped(timeline: Element, surface: HTMLElement) {
    const bounds = timeline.getBoundingClientRect();
    for (let parent = timeline.parentElement; parent; parent = parent.parentElement) {
        if (parent === surface || getComputedStyle(parent).overflowX !== "visible") {
            const clip = parent.getBoundingClientRect();
            if (
                clip.width &&
                (bounds.left < clip.left - tolerance || bounds.right > clip.right + tolerance)
            )
                return true;
        }
        if (parent === surface) break;
    }
    return false;
}

function layoutFault(
    { surface, header }: Frame,
    panel: HTMLElement,
    target: DOMRect,
    timeline: Element | undefined,
): Fault | undefined {
    const main = surface.getBoundingClientRect();
    const bar = header.getBoundingClientRect();
    const aligned = (bounds: DOMRect) =>
        Math.abs(bounds.left - target.left) <= tolerance &&
        Math.abs(bounds.right - target.right) <= tolerance &&
        Math.abs(bounds.top - target.top) <= tolerance;
    if (
        !aligned(main) ||
        !aligned(bar) ||
        !bar.height ||
        !header.checkVisibility({ visibilityProperty: true }) ||
        bar.bottom > main.bottom ||
        Math.abs(main.bottom - target.bottom) > tolerance
    )
        return "bounds";
    if (timeline && clipped(timeline, surface)) return "clipped";
    if (
        getComputedStyle(panel).clipPath === "none" ||
        panel.contains(
            document.elementFromPoint(main.left + main.width / 2, main.top + main.height / 2),
        )
    )
        return "covered";
    return undefined;
}

function watchLayout(fallback: (fault: Fault) => void) {
    let timer: number | undefined;
    let previous: Fault | undefined;
    let read: () => Fault | undefined;

    function cancel() {
        window.clearTimeout(timer);
        timer = undefined;
        previous = undefined;
    }
    function verify() {
        timer = undefined;
        const fault = read();
        if (!fault || document.hidden) return cancel();
        if (fault === previous) {
            cancel();
            fallback(fault);
            return;
        }
        previous = fault;
        timer = window.setTimeout(verify, 180);
    }
    return {
        cancel,
        schedule(check: typeof read) {
            read = check;
            timer ??= window.setTimeout(verify, 180);
        },
    };
}

function sameElements(current: Frame, next: Frame | undefined) {
    return (
        next?.row === current.row &&
        next.header === current.header &&
        next.surface === current.surface &&
        next.shell === current.shell
    );
}

function measure(frame: Frame, box: DOMRect) {
    const { shell, row, header, surface } = frame;
    const bounds = row.getBoundingClientRect();
    const main = surface.getBoundingClientRect();
    const left = main.left - bounds.left;
    const right = bounds.right - main.right;
    const zoom = row.currentCSSZoom;
    if (!(zoom > 0 && main.width > 0 && main.height > 0 && left >= -1 && right >= -1)) return;
    const viewport = shell.getBoundingClientRect();
    row.setAttribute(floatingRow, "");
    header.setAttribute(floatingTitle, "");
    return {
        box,
        frame,
        matches(next: ReturnType<typeof resolveFrame>) {
            if (!sameElements(frame, next) || row.currentCSSZoom !== zoom) return false;
            const offset = surface.getBoundingClientRect().left - row.getBoundingClientRect().left;
            if (Math.abs(offset - left) > 0.5) return false;
            const size = shell.getBoundingClientRect();
            return (
                size.width === viewport.width &&
                size.height === viewport.height &&
                size.x === viewport.x &&
                size.y === viewport.y
            );
        },
        release() {
            row.removeAttribute(floatingRow);
            header.removeAttribute(floatingTitle);
        },
        rules(opening: DOMRect) {
            return `
                [${floatingRow}] {
                    position: fixed !important;
                    inset: ${opening.top / zoom}px auto auto ${(opening.left - left) / zoom}px !important;
                    width: ${(opening.width + left + right) / zoom}px !important;
                    height: ${opening.height / zoom}px !important;
                    margin: 0 !important;
                    box-sizing: border-box !important;
                    contain: layout !important;
                }
                [${floatingTitle}] {
                    top: 0 !important;
                    -webkit-app-region: no-drag !important;
                }
            `;
        },
    };
}

function watchSizes(refresh: () => void) {
    let timeline: Element | undefined;
    let pending: number | undefined;
    const sizes = new ResizeObserver(() => {
        pending ??= requestAnimationFrame(() => {
            pending = undefined;
            refresh();
        });
    });
    function observe(frame: Frame | undefined) {
        sizes.disconnect();
        if (pending !== undefined) cancelAnimationFrame(pending);
        pending = undefined;
        timeline = undefined;
        if (frame) {
            sizes.observe(frame.shell);
            sizes.observe(frame.surface);
            sizes.observe(frame.header);
        }
    }
    return {
        observe,
        transcript(element: Element | undefined) {
            if (timeline === element) return;
            if (timeline) sizes.unobserve(timeline);
            if (element) sizes.observe(element);
            timeline = element;
        },
    };
}

export function conversationFrame(refresh: () => void, fallback: (fault: Fault) => void) {
    const guard = watchLayout(fallback);
    const sizes = watchSizes(refresh);
    let current: ReturnType<typeof measure>;
    return {
        box(surface: (() => HTMLElement | null) | undefined, naturalBox: () => DOMRect | null) {
            if (current?.matches(resolveFrame(surface?.()))) return current.box;
            const previous = current?.frame;
            current?.release();
            const frame = resolveFrame(surface?.());
            const box = naturalBox();
            current = frame && box ? measure(frame, box) : undefined;
            if (!previous || !sameElements(previous, current?.frame)) sizes.observe(current?.frame);
            return box;
        },
        rules: (opening: DOMRect) => current?.rules(opening),
        check(board: HTMLElement, viewport: DOMRect | undefined, transcript: Element | undefined) {
            if (current) sizes.transcript(transcript);
            guard.schedule(() =>
                current && viewport
                    ? layoutFault(current.frame, board, viewport, transcript)
                    : "missing-frame",
            );
        },
        cancel: guard.cancel,
        release() {
            guard.cancel();
            sizes.observe(undefined);
            current?.release();
            current = undefined;
        },
    };
}
