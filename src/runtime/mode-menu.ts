/// <reference lib="dom" />

import { reselectNativeMode } from "../extensions/desktop/mode-commands.js";
import {
    currentModeBinding,
    type ModePopup,
    modeBinding,
    rowLabels,
} from "../extensions/desktop/mode-control.js";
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

function enhancement(selected: HTMLElement, current: WindowMode) {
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
    return item;
}

function appendChoice(
    { menu, rows, selected }: ModePopup,
    current: WindowMode,
    read: () => ModePopup | undefined,
    choose: (enhancer: boolean) => void,
) {
    const item = enhancement(selected, current);
    if (!item) return;
    selected.parentElement?.append(item);
    const matches = (next?: ModePopup) =>
        next?.menu === menu &&
        next.selected === selected &&
        item.parentElement === selected.parentElement &&
        next.rows.length === rows.length &&
        rows.every((row, i) => row === next.rows[i]);
    const live = () => matches(read());
    const events = new AbortController();
    const { signal } = events;
    item.addEventListener(
        "click",
        (event) => {
            if (!event.defaultPrevented && live()) choose(true);
        },
        { signal },
    );
    item.addEventListener(
        "pointermove",
        () => {
            if (document.activeElement !== item && live()) item.focus({ preventScroll: true });
        },
        { signal },
    );
    item.addEventListener("focus", () => item.setAttribute("data-highlighted", ""), { signal });
    item.addEventListener("blur", () => item.removeAttribute("data-highlighted"), { signal });
    selected.addEventListener(
        "click",
        (event) => {
            if (!event.defaultPrevented && current.enhancer && live()) choose(false);
        },
        { signal },
    );
    menu.addEventListener(
        "keydown",
        (event) => {
            if (live()) handleMenuKey(event, rows, item);
        },
        {
            capture: true,
            signal,
        },
    );
    return {
        matches,
        remove() {
            events.abort();
            selected.removeAttribute("data-codex-enhancer-selected");
            item.remove();
        },
    };
}

export function createModeMenu(allowed: () => boolean, changed: (enhancer: boolean) => void) {
    let mode: WindowMode | undefined;
    let surface: HTMLElement | undefined;
    let trigger: HTMLButtonElement | undefined;
    let choice: ReturnType<typeof appendChoice>;
    let restoreLabel: (() => void) | undefined;

    function activeBinding() {
        if (
            !mode ||
            !surface?.isConnected ||
            surface.getAttribute(productModeAttribute) !== mode.native
        )
            return;
        const binding = currentModeBinding();
        return binding?.native === mode.native && binding.button === trigger ? binding : undefined;
    }

    function select(enhancer: boolean) {
        if (!mode || !trigger) return;
        const permitted = allowed();
        if (!permitted) return;
        const next = selectMode(mode, enhancer ? "enhancer" : mode.native, permitted);
        if (enhancer)
            trigger.dispatchEvent(
                new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
            );
        if (activeBinding()) update(next, trigger);
    }

    function reselect() {
        const active = mode,
            button = trigger,
            owner = surface;
        if (!active?.enhancer || !button?.isConnected || !owner || !allowed()) return;
        if (owner.getAttribute(productModeAttribute) !== active.native) return;
        const apply = () => {
            if (active !== mode || button !== trigger || owner !== surface) return;
            if (!activeBinding()) return;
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
        if (choice && (mode !== next || trigger !== binding?.button || !choice.matches(popup))) {
            choice.remove();
            choice = undefined;
        }
        trigger = binding?.button;
        mode = next;
        if (mode && popup && !choice)
            choice = appendChoice(popup, mode, () => activeBinding()?.popup, select);
        if (!!previous?.enhancer !== !!mode?.enhancer) changed(!!mode?.enhancer);
    }

    function modernChoice(button: HTMLButtonElement | undefined) {
        if (!button || button.textContent?.trim() !== "ChatGPTChatGPT" || !allowed()) return;
        const menu = document.querySelector<HTMLElement>(
            `[role="menu"][aria-labelledby="${CSS.escape(button.id)}"]`,
        );
        const row = menu?.querySelector<HTMLElement>('[role="menuitem"]');
        if (!menu || !row || menu.querySelector("[data-codex-enhancer-choice]")) return;
        const item = row.cloneNode(true) as HTMLElement;
        item.setAttribute("data-codex-enhancer-choice", "");
        const labels = item.querySelectorAll("span");
        if (labels[0]) labels[0].textContent = "Enhancer";
        if (labels[1]) labels[1].textContent = "按状态浏览会话，打开看板";
        item.querySelector("svg")?.remove();
        item.addEventListener("click", () => {
            if (!allowed()) return;
            item.remove();
            update({ native: "work", enhancer: true }, button);
            changed(true);
        });
        row.parentElement?.append(item);
    }

    return {
        reconcile(container: HTMLElement | undefined, button: HTMLButtonElement | undefined) {
            surface = container;
            const native = readProductMode(container?.getAttribute(productModeAttribute));
            const canLeave = !mode?.enhancer || mode.native === native || allowed();
            update(native && observeProductMode(mode, native, canLeave), button);
            modernChoice(button);
            return !!mode && !!trigger;
        },
        stop: () => update(),
    };
}
