const actionsMarker = "data-codex-enhancer-conversation-actions";
const endSlot = '[data-app-shell-header-slot="end"] > :last-child > :only-child';
const icons = {
    expand: "M 3 6 V 3 H 6 M 10 3 H 13 V 6 M 13 10 V 13 H 10 M 6 13 H 3 V 10",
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

function action(name: "toggle" | "close", run: () => void) {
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

export function conversationActions(toggleLayout: () => void, closeOverlay: () => void) {
    const group = document.createElement("div");
    const style = document.createElement("style");
    const toggle = action("toggle", toggleLayout);
    const close = action("close", closeOverlay);
    group.setAttribute(actionsMarker, "");
    labelShellButton(close.button, "关闭会话");
    close.icon.setAttribute("d", icons.close);
    style.textContent = `
        [${actionsMarker}] { display: inline-flex; align-items: center; gap: 2px; flex: none; }
        [${actionsMarker}] button {
            display: grid; place-items: center; width: 28px; height: 28px; padding: 0;
            border: 0; border-radius: 6px; background: transparent; color: inherit;
            cursor: pointer; pointer-events: auto; -webkit-app-region: no-drag;
        }
        [${actionsMarker}] button[hidden] { display: none; }
        [${actionsMarker}] button:hover { background: light-dark(#2020200d, #ffffff18); }
        [${actionsMarker}] button:focus-visible { outline: 2px solid Highlight; outline-offset: -2px; }
    `;
    group.append(style, toggle.button, close.button);
    function setExpanded(expanded: boolean) {
        toggle.icon.setAttribute("d", expanded ? icons.restore : icons.expand);
        labelShellButton(toggle.button, expanded ? "还原会话" : "展开会话");
        close.button.hidden = expanded;
    }
    setExpanded(false);
    return {
        setExpanded,
        place(titlebar: HTMLElement | null) {
            const slot = titlebar?.querySelector(endSlot);
            if (slot && group.parentElement !== slot) slot.append(group);
            if (!slot) group.remove();
            return Boolean(slot);
        },
        remove: () => group.remove(),
        focus: () => toggle.button.focus({ preventScroll: true }),
    };
}
