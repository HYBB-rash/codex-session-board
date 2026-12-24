/// <reference lib="dom" />

const floatingRow = "data-codex-enhancer-conversation-frame";
const floatingTitle = "data-codex-enhancer-conversation-titlebar";
const titlebar = '[data-app-shell-titlebar]:not([data-app-shell-active-page="false"] *)';

function resolveFrame(surface: HTMLElement) {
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

function measure(frame: NonNullable<ReturnType<typeof resolveFrame>>, box: DOMRect) {
    const { shell, row, header, surface } = frame;
    const bounds = row.getBoundingClientRect();
    const main = surface.getBoundingClientRect();
    const left = main.left - bounds.left;
    const right = bounds.right - main.right;
    const zoom = row.currentCSSZoom;
    if (!(zoom > 0 && main.width > 0 && main.height > 0 && left >= -1 && right >= -1)) return;
    const viewport = shell.getBoundingClientRect();
    const sidebar = shell.getAttribute("data-app-shell-sidebar-open");
    row.setAttribute(floatingRow, "");
    header.setAttribute(floatingTitle, "");
    return {
        box,
        matches(next: ReturnType<typeof resolveFrame>) {
            if (
                next?.row !== row ||
                next.header !== header ||
                next.surface !== surface ||
                next.shell !== shell ||
                shell.getAttribute("data-app-shell-sidebar-open") !== sidebar ||
                row.currentCSSZoom !== zoom
            )
                return false;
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

export function conversationFrame(refresh: () => void) {
    let current: ReturnType<typeof measure>;
    const sizes = new ResizeObserver(refresh);
    function release() {
        sizes.disconnect();
        current?.release();
        current = undefined;
    }
    return {
        box(surface: HTMLElement | null, naturalBox: () => DOMRect | null) {
            const frame = surface ? resolveFrame(surface) : undefined;
            if (current?.matches(frame)) return current.box;
            release();
            const box = naturalBox();
            if (frame && box) {
                current = measure(frame, box);
                if (current) {
                    sizes.observe(frame.shell);
                    sizes.observe(frame.surface);
                }
            }
            return box;
        },
        rules: (opening: DOMRect) => current?.rules(opening),
        release,
    };
}
