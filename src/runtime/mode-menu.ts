/// <reference lib="dom" />

import { reselectNativeMode } from "../extensions/desktop/mode-commands.js";
import { modeBinding, type modePopup, rowLabels } from "../extensions/desktop/mode-control.js";
import {
    observeProductMode,
    productModeAttribute,
    readProductMode,
    selectMode,
    type WindowMode,
} from "../extensions/desktop/product-mode.js";

function selectionLabel(button: HTMLButtonElement, mode: WindowMode, reselect: () => void) {
    const label = button.ariaLabel;
    const name = button.textContent?.trim();
    if (!label || !name || !label.includes(name)) return;
    const enhanced = label.replace(name, "Enhancer");
    button.ariaLabel = enhanced;
    button.setAttribute("data-codex-enhancer-mode", mode.native);
    button.addEventListener(reselectNativeMode, reselect);
    return () => {
        if (button.ariaLabel === enhanced) button.ariaLabel = label;
        button.removeAttribute("data-codex-enhancer-mode");
        button.removeEventListener(reselectNativeMode, reselect);
    };
}

function moveSelection(key: string, rows: HTMLElement[], item: HTMLElement) {
    const active = document.activeElement;
    if (key === "End") return item;
    if (key === "ArrowDown" && active === rows.at(-1)) return item;
    if (key === "ArrowUp" && active === rows[0]) return item;
    if (active !== item) return;
    if (key === "ArrowUp") return rows.at(-1);
    if (key === "ArrowDown" || key === "Home") return rows[0];
    return undefined;
}

function handleMenuKey(event: KeyboardEvent, rows: HTMLElement[], item: HTMLElement) {
    if (
        event.isComposing ||
        event.defaultPrevented ||
        event.altKey ||
        event.metaKey ||
        event.ctrlKey
    )
        return;
    const activate = document.activeElement === item && ["Enter", " "].includes(event.key);
    const target = moveSelection(event.key, rows, item);
    if (!activate && !target) return;
    event.preventDefault();
    event.stopPropagation();
    if (activate) item.click();
    else target?.focus({ preventScroll: true });
}

type Popup = NonNullable<ReturnType<typeof modePopup>>;

function appendChoice(
    { menu, rows, selected }: Popup,
    current: WindowMode,
    choose: (enhancer: boolean) => void,
) {
    const item = selected.cloneNode(true) as HTMLElement;
    const [title, description] = rowLabels(item);
    if (!title) return;
    title.textContent = "Enhancer";
    if (description)
        description.textContent = navigator.language.startsWith("zh")
            ? "按状态浏览会话，打开看板"
            : "Organize sessions by status";
    item.removeAttribute("id");
    item.removeAttribute("aria-label");
    item.removeAttribute("aria-labelledby");
    item.removeAttribute("aria-checked");
    item.removeAttribute("data-radix-collection-item");
    item.removeAttribute("data-highlighted");
    item.tabIndex = -1;
    item.setAttribute("data-codex-enhancer-choice", "");
    if (!current.enhancer) item.querySelector("svg")?.remove();
    else selected.setAttribute("data-codex-enhancer-selected", "");
    selected.parentElement?.append(item);
    const events = new AbortController();
    const { signal } = events;
    item.addEventListener("click", () => choose(true), { signal });
    item.addEventListener("pointermove", () => item.focus({ preventScroll: true }), { signal });
    item.addEventListener("focus", () => item.setAttribute("data-highlighted", ""), { signal });
    item.addEventListener("blur", () => item.removeAttribute("data-highlighted"), { signal });
    selected.addEventListener(
        "click",
        (event) => {
            if (!event.defaultPrevented && current.enhancer) choose(false);
        },
        { signal },
    );
    menu.addEventListener("keydown", (event) => handleMenuKey(event, rows, item), {
        capture: true,
        signal,
    });
    return () => {
        events.abort();
        selected.removeAttribute("data-codex-enhancer-selected");
        item.remove();
    };
}

export function createModeMenu(allowed: () => boolean, changed: (enhancer: boolean) => void) {
    let mode: WindowMode | undefined;
    let surface: HTMLElement | undefined;
    let trigger: HTMLButtonElement | undefined;
    let menu: HTMLElement | null = null;
    let removeChoice: (() => void) | undefined;
    let restoreLabel: (() => void) | undefined;

    function select(enhancer: boolean) {
        if (!mode || !trigger?.isConnected || trigger.ariaExpanded !== "true" || !menu?.isConnected)
            return;
        const next = selectMode(mode, enhancer ? "enhancer" : mode.native, allowed());
        if (enhancer)
            trigger.dispatchEvent(
                new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
            );
        update(next, trigger);
    }

    function reselect() {
        const active = mode,
            button = trigger,
            owner = surface;
        if (!active?.enhancer || !button?.isConnected || !owner || !allowed()) return;
        if (owner.getAttribute(productModeAttribute) !== active.native) return;
        const apply = () => {
            if (active !== mode || button !== trigger || owner !== surface) return;
            if (
                !owner.isConnected ||
                !button.isConnected ||
                owner.getAttribute(productModeAttribute) !== active.native
            )
                return;
            update(selectMode(active, active.native, allowed()), button);
        };
        if (owner.isConnected) apply();
        else requestAnimationFrame(apply);
    }

    function label(next?: WindowMode, button?: HTMLButtonElement) {
        if (
            button !== trigger ||
            next !== mode ||
            (mode?.enhancer && !button?.ariaLabel?.includes("Enhancer"))
        ) {
            restoreLabel?.();
            restoreLabel =
                button && next?.enhancer ? selectionLabel(button, next, reselect) : undefined;
        }
    }

    function update(next?: WindowMode, button?: HTMLButtonElement) {
        const previous = mode;
        const binding = button && modeBinding(button, next?.native);
        const popup = binding?.popup;
        label(next, binding?.button);
        if (popup?.menu !== menu || mode !== next || trigger !== binding?.button) {
            removeChoice?.();
            menu = popup?.menu ?? null;
            removeChoice = undefined;
        }
        trigger = binding?.button;
        mode = next;
        if (mode && popup && !removeChoice) removeChoice = appendChoice(popup, mode, select);
        if (!!previous?.enhancer !== !!mode?.enhancer) changed(!!mode?.enhancer);
    }

    return {
        reconcile(container: HTMLElement | undefined, button: HTMLButtonElement | undefined) {
            surface = container;
            const native = readProductMode(container?.getAttribute(productModeAttribute));
            const canLeave = !mode?.enhancer || mode.native === native || allowed();
            update(native && observeProductMode(mode, native, canLeave), button);
            return !!mode && !!trigger;
        },
        stop: () => update(),
    };
}
