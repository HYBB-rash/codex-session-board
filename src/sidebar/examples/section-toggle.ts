import type { SidebarTaskSurface } from "../contract.js";

export function mountSectionToggle(surface: SidebarTaskSurface) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Hide native sections";
    button.setAttribute("aria-pressed", "false");
    const events = new AbortController();
    let hidden = false;

    function setHidden(nextHidden: boolean) {
        hidden = nextHidden;
        surface.setNativeSectionsHidden(hidden);
        button.setAttribute("aria-pressed", String(hidden));
    }

    button.addEventListener("click", () => setHidden(!hidden), { signal: events.signal });
    button.addEventListener(
        "keydown",
        (event) => {
            if (
                event.defaultPrevented ||
                event.key !== "Escape" ||
                !hidden ||
                event.target !== button ||
                !button.matches(":focus")
            ) {
                return;
            }
            event.preventDefault();
            setHidden(false);
        },
        { signal: events.signal },
    );

    surface.container.append(button);
    return () => {
        if (events.signal.aborted) return;
        events.abort();
        setHidden(false);
        button.remove();
    };
}
