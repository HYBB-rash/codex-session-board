import { sidebarDetached } from "./contract.js";

const scrolling = "data-codex-enhancer-scrolling";

export function scrollbarStyle(selector: string) {
    return `
        @media (forced-colors: none) {
            ${selector} {
                scrollbar-color: transparent transparent;
            }
            ${selector}[${scrolling}] {
                scrollbar-color: var(--scrollbar-color, color-mix(in srgb, currentColor 35%, transparent)) transparent;
            }
            @media (prefers-reduced-motion: no-preference) {
                ${selector}:not([${scrolling}]) {
                    transition: scrollbar-color 160ms ease-out;
                }
            }
        }
    `;
}

export function watchScrollbar(
    container: HTMLElement,
    root: HTMLElement | ShadowRoot,
    selector: string,
) {
    let active: HTMLElement | undefined;
    let timer: number | undefined;
    function reset() {
        window.clearTimeout(timer);
        active?.removeAttribute(scrolling);
        active = undefined;
    }
    function reveal({ target }: Event) {
        if (!(target instanceof HTMLElement) || !target.matches(selector)) return;
        if (target === active) {
            window.clearTimeout(timer);
            return;
        }
        reset();
        active = target;
        active.setAttribute(scrolling, "");
    }
    function fade({ target }: Event) {
        if (target !== active) return;
        window.clearTimeout(timer);
        timer = window.setTimeout(reset, 800);
    }
    container.addEventListener(sidebarDetached, reset);
    root.addEventListener("scroll", reveal, true);
    root.addEventListener("scrollend", fade, true);
    return () => {
        container.removeEventListener(sidebarDetached, reset);
        root.removeEventListener("scroll", reveal, true);
        root.removeEventListener("scrollend", fade, true);
        reset();
    };
}
