import type { ProductMode } from "./product-mode.js";
import { sidebarBuild } from "./renderer.js";

export function modeTitle(title: string): ProductMode | undefined {
    if (title === "ChatGPT Work") return "work";
    if (title === "Codex") return "codex";
    return undefined;
}

export function triggerMode(button: HTMLButtonElement) {
    const title = button.textContent?.trim();
    if (!title) return;
    const mode = modeTitle(title);
    if (!mode || !button.id || !["true", "false"].includes(button.ariaExpanded ?? "")) return;
    const label = button.ariaLabel;
    if (label?.includes(title)) return mode;
    if (button.getAttribute("data-codex-enhancer-mode") === mode && label?.includes("Enhancer"))
        return mode;
    return undefined;
}

export function nativeModeControl(covered = false): HTMLButtonElement | undefined {
    const build = sidebarBuild();
    if (build === "legacy" || build === "ambiguous-renderer") return;
    const sidebar = document.querySelectorAll<HTMLButtonElement>(
        '[data-sidebar-navigation-root="true"] :is(nav,[role="navigation"],[data-sidebar-primary-navigation="true"]) button[aria-haspopup="menu"]',
    );
    const candidates = [...sidebar].filter(
        (button) =>
            button.isConnected &&
            !button.disabled &&
            button.ariaDisabled !== "true" &&
            triggerMode(button),
    );
    const controls = candidates.filter((button) =>
        button.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
    );
    const [single] = candidates;
    if (covered && !controls.length && candidates.length === 1 && single?.checkVisibility())
        return single;
    return controls.length === 1 ? controls[0] : undefined;
}
