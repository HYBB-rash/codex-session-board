import { common } from "../i18n/common.js";
import { getLocale } from "../i18n/core.js";
import { shell } from "../i18n/shell.js";
import type { ConversationCommands } from "../navigation/contract.js";

const actionsMarker = "data-codex-enhancer-conversation-actions";
const gap = 20;
const width = 36;
export const conversationActionSpace = gap + width;

const icons = {
    link: "M6 5 8 3a3.54 3.54 0 0 1 5 5l-2 2M5 6 3 8a3.54 3.54 0 0 0 5 5l2-2M6 10l4-4",
    copied: "m3 8 3 3 7-7",
    archive: "M2 2.5h12v3H2z M3 5.5v7.8h10V5.5 M6.5 8h3",
    expand: "M 3 6 V 3 H 6 M 10 3 H 13 V 6 M 13 10 V 13 H 10 M 6 13 H 3 V 10",
    back: "M 7 3 L 2 8 L 7 13 M 2 8 H 14",
    restore: "M 3 6 H 6 V 3 M 10 3 V 6 H 13 M 13 10 H 10 V 13 M 6 13 V 10 H 3",
    close: "M 4 4 L 12 12 M 12 4 L 4 12",
};

export function createShellIcon(): SVGSVGElement {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("aria-hidden", "true");
    return svg;
}

function action(name: "toggle" | "close" | "link" | "archive", run: (event: MouseEvent) => void) {
    const button = document.createElement("button");
    const svg = createShellIcon();
    const path = document.createElementNS(svg.namespaceURI, "path");
    button.type = "button";
    button.setAttribute(`data-codex-enhancer-conversation-${name}`, "");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.45");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.append(path);
    button.append(svg);
    button.addEventListener("click", run);
    return { button, icon: path };
}

export function labelShellButton(button: HTMLButtonElement, text: string) {
    button.setAttribute("aria-label", text);
    button.title = text;
}

const styles = `
        [${actionsMarker}] {
            position: fixed; z-index: 32; box-sizing: border-box; display: flex;
            flex-direction: column; align-items: center; gap: 2px; padding: 3px; width: ${width}px;
            background: var(--color-surface, Canvas); color: var(--color-text, CanvasText);
            border-radius: 12px; -webkit-app-region: no-drag;
            box-shadow: 0 0 0 1px #0001, 0 2px 5px #0001, 0 5px 16px #0001;
        }
        [${actionsMarker}][data-floating]::before {
            content: ""; position: absolute; inset: -5px -5px -5px -${gap}px;
        }
        [${actionsMarker}] button {
            position: relative; display: grid; place-items: center; width: 30px; height: 30px; padding: 0;
            border: 0; border-radius: 50%; background: transparent; color: inherit;
            cursor: pointer; pointer-events: auto; -webkit-app-region: no-drag;
        }
        [${actionsMarker}]:not([data-floating]) { top: calc(50% - 18px); left: 0; border-radius: 0 12px 12px 0; }
        [${actionsMarker}][data-sidebar] {
            position: static; z-index: auto; width: auto; padding: 2px 8px; background: none; box-shadow: none;
        }
        [${actionsMarker}][data-sidebar] button {
            display: flex; align-items: center; gap: 8px; width: 100%; padding: 0 8px;
            border-radius: 8px; font: inherit; font-size: 13px;
            min-height: 30px; height: auto; white-space: normal; overflow-wrap: anywhere;
        }
        [${actionsMarker}][data-sidebar] svg { flex: none; }
        [${actionsMarker}][data-sidebar] button::after { content: attr(aria-label); }
        [${actionsMarker}] button:disabled { opacity: .4; cursor: default; }
        [${actionsMarker}]:not([data-floating]) [data-codex-enhancer-conversation-link],
        [${actionsMarker}]:not([data-floating]) [data-codex-enhancer-conversation-archive],
        [${actionsMarker}] button[hidden] { display: none; }
        [${actionsMarker}] button:hover { background: light-dark(#2020200d, #ffffff18); }
        [${actionsMarker}] button:focus-visible { outline: 2px solid Highlight; outline-offset: -2px; }
    `;

function sessionButtons(group: HTMLElement, active: () => boolean) {
    const field = document.createElement("input");
    field.readOnly = true;
    field.style.cssText =
        "position:absolute;right:100%;top:50%;width:min(360px,65vw);background:Canvas;color:CanvasText;padding:8px;border-radius:8px";
    field.addEventListener("blur", () => field.remove());
    let commands: ConversationCommands = {};
    let pressed: ConversationCommands["archive"];
    let feedback: number | undefined;
    const link = action("link", () => void copy());
    const archive = action("archive", (event: MouseEvent) => {
        const submit = event.detail ? pressed : commands.archive;
        pressed = undefined;
        if (event.detail < 2 && active() && !archive.button.disabled) submit?.();
    });
    archive.icon.setAttribute("d", icons.archive);
    archive.button.addEventListener("pointerdown", () => {
        pressed = commands.archive;
    });
    archive.button.addEventListener("pointercancel", () => {
        pressed = undefined;
    });

    function refreshLink() {
        const key = feedback !== undefined ? "copied" : commands.url ? "copy" : "noLink";
        labelShellButton(link.button, shell(key));
    }
    function refreshArchive() {
        labelShellButton(
            archive.button,
            commands.archive ? common("archive") : commands.reason || shell("noArchive"),
        );
    }
    function resetLink() {
        field.blur();
        field.remove();
        field.value = "";
        window.clearTimeout(feedback);
        feedback = undefined;
        link.icon.setAttribute("d", icons.link);
        refreshLink();
    }
    async function copy() {
        const { url } = commands;
        if (!active() || !url) return;

        try {
            await navigator.clipboard.writeText(url);
        } catch {
            if (!active() || url !== commands.url || !group.isConnected) return;
            resetLink();
            field.value = url;
            group.append(field);
            field.select();
            return;
        }
        if (!active() || url !== commands.url || !group.isConnected) return;
        resetLink();

        link.icon.setAttribute("d", icons.copied);
        feedback = window.setTimeout(resetLink, 2600);
        refreshLink();
    }
    link.button.hidden = archive.button.hidden = true;
    group.append(link.button, archive.button);
    return {
        refresh() {
            field.setAttribute("aria-label", shell("manualCopy"));
            refreshLink();
            refreshArchive();
        },
        reset() {
            resetLink();
        },
        update(next: ConversationCommands) {
            const previous = commands;
            commands = next;
            if (link.button.hidden || previous.url !== next.url) resetLink();
            link.button.hidden = archive.button.hidden = false;
            link.button.disabled = !next.url;
            archive.button.disabled = !next.archive;
            if (!next.archive) pressed = undefined;
            refreshArchive();
        },
    };
}

export function conversationActions(
    active: () => boolean,
    toggleLayout: () => void,
    closeOverlay: () => void,
) {
    const group = document.createElement("div");
    const style = document.createElement("style");
    const toggle = action("toggle", toggleLayout);
    const close = action("close", closeOverlay);
    group.setAttribute(actionsMarker, "");
    group.setAttribute("role", "group");
    close.icon.setAttribute("d", icons.close);
    style.textContent = styles;
    group.append(style, close.button, toggle.button);
    const tools = sessionButtons(group, active);
    let focused: boolean | undefined;
    function refresh() {
        group.lang = getLocale();
        group.setAttribute("aria-label", shell("session"));
        const back = close.button.hasAttribute("data-return-to-board");
        labelShellButton(close.button, shell(back ? "returnToBoard" : "close"));
        labelShellButton(toggle.button, shell(focused ? "restore" : "expand"));
        tools.refresh();
    }
    function mount(parent: HTMLElement, expanded: boolean) {
        if (group.parentElement !== parent) parent.append(group);
        group.toggleAttribute("data-sidebar", parent !== document.body);
        if (focused === expanded) return;
        focused = expanded;
        if (expanded) tools.reset();
        group.toggleAttribute("data-floating", !expanded);
        toggle.icon.setAttribute("d", expanded ? icons.restore : icons.expand);
        refresh();
        close.button.hidden = expanded;
    }
    return {
        refresh,
        update: tools.update,
        float(frame: DOMRect) {
            mount(document.body, false);
            group.style.left = `${frame.right + gap}px`;
            group.style.top = `${frame.top}px`;
        },
        restoreIn(sidebar?: HTMLElement) {
            mount(
                sidebar?.checkVisibility({ visibilityProperty: true }) ? sidebar : document.body,
                true,
            );
            group.style.left = "";
            group.style.top = "";
        },
        returnToBoard() {
            mount(document.body, true);
            if (!toggle.button.isConnected) return;
            group.style.left = "";
            group.style.top = "";
            toggle.button.remove();
            close.button.setAttribute("data-return-to-board", "");
            refresh();
            close.icon.setAttribute("d", icons.back);
            close.button.hidden = false;
        },
        contains: (target: Element) => group.contains(target),
        remove() {
            tools.reset();
            group.remove();
        },
        focus: () => toggle.button.focus({ preventScroll: true }),
    };
}
