import { sidebarBuild } from "./renderer.js";

function labelledMode(button: HTMLButtonElement) {
    if (!button.ariaLabel || !["true", "false"].includes(button.ariaExpanded ?? "")) return false;
    const native = button.querySelector(".sr-only")?.textContent?.trim();
    if (!native || (native !== "ChatGPT Work" && native !== "Codex")) return false;
    return (
        button.ariaLabel.includes(native) ||
        (button.hasAttribute("data-codex-enhancer-mode") && button.ariaLabel.includes("Enhancer"))
    );
}

export function nativeModeControl(covered = false): HTMLButtonElement | undefined {
    const build = sidebarBuild();
    if (build === "legacy" || build === "ambiguous-renderer") return;
    const standard = document.querySelectorAll<HTMLButtonElement>(
        '[data-sidebar-navigation-root="true"] nav button[data-size="lg"][data-optically-align="start"][aria-haspopup="menu"]',
    );
    const sidebar = document.querySelectorAll<HTMLButtonElement>(
        '[data-sidebar-navigation-root="true"] nav button[aria-haspopup="menu"]',
    );
    const candidates = [...standard];
    for (const button of sidebar)
        if (!candidates.includes(button) && labelledMode(button)) candidates.push(button);
    const controls = candidates.filter(
        (button) => !button.disabled && button.checkVisibility({ visibilityProperty: true }),
    );
    const [single] = candidates;
    if (
        covered &&
        !controls.length &&
        candidates.length === 1 &&
        !single?.disabled &&
        single?.checkVisibility()
    )
        return single;
    return controls.length === 1 ? controls[0] : undefined;
}
