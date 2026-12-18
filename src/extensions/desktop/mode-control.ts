import type { ProductMode } from "./product-mode.js";
import { sidebarBuild } from "./renderer.js";

function modeTitle(title: string): ProductMode | undefined {
    if (title === "ChatGPT Work" || title === "ChatGPT 工作") return "work";
    if (title === "Codex") return "codex";
    return undefined;
}

function triggerMode(button: HTMLButtonElement) {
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

export function rowLabels(row: HTMLElement) {
    const text = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    const labels: Node[] = [];
    for (let node = text.nextNode(); node; node = text.nextNode()) {
        if (node.textContent?.trim() && !node.parentElement?.closest("svg")) labels.push(node);
    }
    return labels;
}

function selectedRow(row: HTMLElement) {
    if (row.ariaChecked !== null) return row.ariaChecked === "true";
    return !!row.querySelector("svg");
}

export interface ModePopup {
    menu: HTMLElement;
    rows: HTMLElement[];
    selected: HTMLElement;
}

function selectable(row: HTMLElement) {
    return row.ariaDisabled !== "true" && !row.hasAttribute("disabled") && row.checkVisibility();
}

function modePopup(button: HTMLButtonElement, native: ProductMode): ModePopup | undefined {
    const id = button.getAttribute("aria-controls");
    if (!id || !button.id || !button.isConnected) return;
    const menu = document.getElementById(id);
    if (
        menu?.role !== "menu" ||
        !menu.checkVisibility() ||
        menu.getAttribute("aria-labelledby") !== button.id ||
        document.querySelectorAll(`#${CSS.escape(button.id)}`).length !== 1 ||
        document.querySelectorAll(`#${CSS.escape(id)}`).length !== 1
    )
        return;
    const rows = [
        ...menu.querySelectorAll<HTMLElement>(
            '[role="menuitem"]:not([data-codex-enhancer-choice])',
        ),
    ];
    if (menu.querySelector('[role="menuitemradio"],[role="menuitemcheckbox"]')) return;
    const marked = rows.filter(selectedRow);
    const selected = marked[0];
    if (
        !selected ||
        marked.length !== 1 ||
        rows.some((row) => row.parentElement !== selected.parentElement)
    )
        return;
    const labels = rows.map((row) => rowLabels(row)[0]?.textContent?.trim() ?? "");
    if (labels.includes("Enhancer") || !selectable(selected)) return;
    const titles = labels.map(modeTitle);
    if (
        titles[rows.indexOf(selected)] !== native ||
        !titles.includes("work") ||
        !titles.includes("codex") ||
        titles.filter(Boolean).length !== 2
    )
        return;
    return { menu, rows: rows.filter(selectable), selected };
}

export function modeBinding(button: HTMLButtonElement, native: ProductMode | undefined) {
    if (!native || triggerMode(button) !== native) return;
    if (button.ariaExpanded !== "true") return { button, native, popup: undefined };
    const popup = modePopup(button, native);
    if (popup) return { button, native, popup };
    return undefined;
}

export function currentModeBinding(covered = false) {
    const build = sidebarBuild();
    if (build === "legacy" || build === "ambiguous-renderer") return;
    const sidebar = document.querySelectorAll<HTMLButtonElement>(
        '[data-sidebar-navigation-root="true"] :is(nav,[role="navigation"],[data-sidebar-primary-navigation="true"]) button[aria-haspopup="menu"]',
    );
    const candidates = [...sidebar].filter(
        (button) =>
            button.isConnected &&
            !button.disabled &&
            !button.hidden &&
            button.ariaHidden !== "true" &&
            button.ariaDisabled !== "true" &&
            triggerMode(button),
    );
    const controls = candidates.filter((button) =>
        button.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
    );
    const [single] = candidates;
    if (covered && !controls.length && candidates.length === 1 && single?.checkVisibility())
        controls.push(single);
    const button = controls.length === 1 ? controls[0] : undefined;
    return button && modeBinding(button, triggerMode(button));
}

export function nativeModeControl(covered = false): HTMLButtonElement | undefined {
    return currentModeBinding(covered)?.button;
}
