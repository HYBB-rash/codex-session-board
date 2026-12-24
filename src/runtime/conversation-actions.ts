const actionsMarker = "data-codex-enhancer-conversation-actions";
const gap = 20;
const width = 36;
export const conversationActionSpace = gap + width;

const icons = {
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
        }
        [${actionsMarker}][data-sidebar] button::after { content: attr(aria-label); }
        [${actionsMarker}] button[hidden] { display: none; }
        [${actionsMarker}] button:hover { background: light-dark(#2020200d, #ffffff18); }
        [${actionsMarker}] button:focus-visible { outline: 2px solid Highlight; outline-offset: -2px; }
    `;

export function conversationActions(toggleLayout: () => void, closeOverlay: () => void) {
    const group = document.createElement("div");
    const style = document.createElement("style");
    const toggle = action("toggle", toggleLayout);
    const close = action("close", closeOverlay);
    group.setAttribute(actionsMarker, "");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "会话窗口");
    labelShellButton(close.button, "关闭会话");
    close.icon.setAttribute("d", icons.close);
    style.textContent = styles;
    group.append(style, close.button, toggle.button);
    let focused: boolean | undefined;
    function mount(parent: HTMLElement, expanded: boolean) {
        if (group.parentElement !== parent) parent.append(group);
        group.toggleAttribute("data-sidebar", parent !== document.body);
        if (focused === expanded) return;
        focused = expanded;
        group.toggleAttribute("data-floating", !expanded);
        toggle.icon.setAttribute("d", expanded ? icons.restore : icons.expand);
        labelShellButton(toggle.button, expanded ? "还原到浮窗" : "展开会话");
        close.button.hidden = expanded;
    }
    return {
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
            labelShellButton(close.button, "返回看板");
            close.icon.setAttribute("d", icons.back);
            close.button.hidden = false;
        },
        contains: (target: Element) => group.contains(target),
        remove: () => group.remove(),
        focus: () => toggle.button.focus({ preventScroll: true }),
    };
}
