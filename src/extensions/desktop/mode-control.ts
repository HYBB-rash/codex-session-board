import type { ProductMode } from "./product-mode.js";
import { sidebarBuild } from "./renderer.js";

const titles = new Map<string, ProductMode>([
    ["ChatGPT", "work"],
    ["ChatGPT Work", "work"],
    ["ChatGPT 工作", "work"],
    ["Codex", "codex"],
]);
const labels = [...titles.keys(), "Enhancer"];
const inactive = '[hidden], [aria-hidden="true"], [data-app-shell-active-page="false"]';

function triggerMode(button: HTMLButtonElement) {
    const title = button.textContent?.trim();
    const mode =
        (title && titles.get(title)) ??
        (title && [...titles].find(([name]) => title === `${name}${name}`)?.[1]);
    if (!mode || !button.id || !["true", "false"].includes(button.ariaExpanded ?? "")) return;
    const label = button.ariaLabel;
    if (!label) return;
    const matches = labels.filter((name) => label.includes(name));
    const distinct = matches.filter(
        (name) => !matches.some((other) => other.length > name.length && other.startsWith(name)),
    );
    const [value, other] = distinct;
    if (!value || other) return;
    const description = label.replace(value, "").trim();
    if (!/(?:\bmode\b|模式|^current[:：]$|^当前[:：]$)/iu.test(description)) return;
    if (value === title) return mode;
    if (value === "Enhancer" && button.getAttribute("data-codex-enhancer-mode") === mode)
        return mode;
    return undefined;
}

export function rowLabels(row: HTMLElement) {
    const labels: Node[] = [];
    try {
        const text = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        for (let node = text.nextNode(); node; node = text.nextNode()) {
            if (node.textContent?.trim() && !node.parentElement?.closest("svg")) labels.push(node);
        }
    } catch {}
    if (labels.length) return labels;
    return [...row.querySelectorAll<HTMLElement>("span")].filter(
        (node) => node.textContent?.trim() && !node.closest("svg"),
    );
}

function selectedRow(row: HTMLElement) {
    if (row.ariaChecked != null) return row.ariaChecked === "true";
    return !!row.querySelector("svg");
}

export interface ModePopup {
    menu: HTMLElement;
    rows: HTMLElement[];
    selected: HTMLElement;
}

function selectable(row: HTMLElement) {
    return (
        row.ariaDisabled !== "true" &&
        !row.hasAttribute("disabled") &&
        !row.closest(`${inactive}, [inert]`) &&
        row.checkVisibility({ visibilityProperty: true })
    );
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
        selected.closest('[role="menu"]') !== menu ||
        rows.some((row) => row.parentElement !== selected.parentElement)
    )
        return;
    const names = rows.map(
        (row) =>
            rowLabels(row)[0]?.textContent?.trim() ?? row.innerText?.split("\n")[0]?.trim() ?? "",
    );
    if (names.includes("Enhancer")) return;
    const modes = names.map((name) => titles.get(name));
    if (
        modes[rows.indexOf(selected)] !== native ||
        !modes.includes("work") ||
        !modes.includes("codex") ||
        modes.filter(Boolean).length !== 2 ||
        rows.some((row, i) => modes[i] && !selectable(row))
    )
        return;
    return { menu, rows: rows.filter(selectable), selected };
}

export function modeBinding(button: HTMLButtonElement, native: ProductMode | undefined) {
    if (!native || triggerMode(button) !== native) return;
    if (button.ariaExpanded !== "true") return { button, native, popup: undefined };
    const popup = modePopup(button, native);
    if (popup) return { button, native, popup };
    if (button.textContent?.trim() !== "ChatGPTChatGPT") return;
    const menu = document.querySelector<HTMLElement>(
        `[role="menu"][aria-labelledby="${CSS.escape(button.id)}"]`,
    );
    const rows = menu
        ? [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter(
              (row) => !row.hasAttribute("data-codex-enhancer-choice"),
          )
        : [];
    const selected = rows.find(selectedRow) ?? rows[0];
    if (!menu || !selected || rows.length !== 2) return;
    return { button, native, popup: { menu, rows, selected } };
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
            button.ariaDisabled !== "true" &&
            (triggerMode(button) || (button.textContent?.trim() === "ChatGPTChatGPT" && "work")) &&
            !button.closest(inactive) &&
            (covered || !button.closest("[inert]")),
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
    const binding = currentModeBinding(covered);
    if (binding) return binding.button;
    const knownModernRenderer =
        window.__officialPlatform === "linux" &&
        [...document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')].some(
            (script) => new URL(script.src).pathname === "/assets/348410.7f40cae9d5.js",
        );
    if (!knownModernRenderer) return;
    return [
        ...document.querySelectorAll<HTMLButtonElement>(
            '[data-sidebar-navigation-root="true"] button[aria-haspopup="menu"]',
        ),
    ].find((button) => button.textContent?.trim() === "ChatGPTChatGPT");
}
