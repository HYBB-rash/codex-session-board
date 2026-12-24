import { commandEvents, stopCommands } from "../extensions/desktop/mode-commands.js";
import { decideInteraction, type InteractionState } from "../navigation/interaction.js";

const escapeBoundary = "data-codex-escape-boundary";
const openPopup = ":popover-open:not(#board-expand, .recent-bubble)";
const nativePopup = `dialog[open], [role=dialog][data-state=open], [role=menu][data-state=open],
    [role=listbox][data-state=open], [data-slot=popover-content][data-state=open],
    [data-composer-overlay-floating-ui=true]`;
const nativeEditor = `[data-history-message-id] [${escapeBoundary}] [contenteditable=true],
    [data-inline-rename-input][${escapeBoundary}]`;

function visible(selector: string) {
    return [...document.querySelectorAll(selector)].find(
        (node) =>
            !node.closest("[inert],[aria-hidden=true],[data-app-shell-active-page=false]") &&
            node.checkVisibility({ visibilityProperty: true }),
    );
}

export function interactionState(
    surface: InteractionState["surface"],
    root?: ShadowRoot | null,
    event?: KeyboardEvent,
): InteractionState {
    const state: InteractionState = { surface };
    if (surface === "conversation" || surface === "focus") {
        if (visible(nativeEditor)) state.edit = "inline";
    } else {
        const dialog = root?.querySelector("dialog[open]");
        if (dialog) state.edit = dialog.ariaBusy === "true" ? "saving" : "editor";
        else if (root?.activeElement?.closest("[data-card-title-editor]")) state.edit = "editor";
    }
    const popup = event?.key === "Escape" ? openPopup : `${openPopup}:not([role=tooltip])`;
    if (root?.querySelector(popup)) state.popup = "board-popup";
    else if (event?.key === "Escape") identifyPopup(state, event, root);
    return state;
}

function identifyPopup(state: InteractionState, event: KeyboardEvent, root?: ShadowRoot | null) {
    const path = event.composedPath();
    const within = (selector: string) =>
        path.some((node) => node instanceof Element && node.matches(selector));
    if (
        (!state.edit && root?.querySelector("#reply-reader:not([hidden])")) ||
        within(".recent-bubble, [data-action=side-chat-activity][aria-expanded=true]")
    )
        state.popup = "board-popup";
    else if (
        state.surface !== "native" &&
        (visible(nativePopup) ||
            (!state.edit &&
                within(`dialog, [role=dialog], [role=menu], [${escapeBoundary}]:not(html)`)))
    )
        state.popup = "native-popup";
}

function shortcut(event: KeyboardEvent) {
    if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
    if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(event.key)) return "switch-mode";
    if (event.key === "Escape") return "escape";
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === "k" && !event.shiftKey) return "native-search";
    if (
        key === "b" &&
        !event.shiftKey &&
        !(event.target instanceof HTMLElement && event.target.isContentEditable)
    )
        return "native-navigation";
    return;
}

type Dismissals = Record<Exclude<InteractionState["surface"], "native">, () => void>;

function dismissible(owner: string): owner is keyof Dismissals {
    return owner === "board" || owner === "drawer" || owner === "conversation" || owner === "focus";
}

function modeActivation(
    event: Event,
    current: () => InteractionState,
    controlForWindow: () => HTMLButtonElement | undefined,
) {
    const path = event.composedPath();
    if (
        !path.some(
            (node) =>
                node instanceof Element && node.matches("button[aria-haspopup=menu], [role=menu]"),
        )
    )
        return;
    const control = controlForWindow();
    if (!control) return;
    const menuId = control.ariaExpanded === "true" && control.getAttribute("aria-controls");
    const menu = menuId ? document.getElementById(menuId) : null;
    if (!path.includes(control) && !(menu?.matches('[role="menu"]') && path.includes(menu))) return;
    if (event instanceof KeyboardEvent && event.repeat && ["Enter", " "].includes(event.key))
        return consume(event);
    if (!decideInteraction(current(), "switch-mode").allowed) consume(event);
}

export function bindInteractions(
    signal: AbortSignal,
    current: (event?: KeyboardEvent) => InteractionState,
    actions: Dismissals & { modeControl(): HTMLButtonElement | undefined },
) {
    const cover = useEscapeBoundary(signal);
    bindCommandEvents(signal, current);
    const activate = (event: Event) => modeActivation(event, current, actions.modeControl);
    let consumedEscape = false;
    function release(event: Event) {
        if (consumedEscape && event.type === "keyup") consume(event);
        consumedEscape = false;
        cover.hold(false);
    }
    function handle(event: KeyboardEvent) {
        const action = shortcut(event);
        if (!action) return;
        if (action === "switch-mode") return activate(event);
        if (action === "escape") return dispatchEscape(event);
        if (!decideInteraction(current(), action).allowed) consume(event);
    }
    function dispatchEscape(event: KeyboardEvent) {
        if (event.repeat && cover.held) return consume(event);
        const { owner, allowed } = decideInteraction(current(event), "escape");
        if (owner === "native") return;
        cover.hold(true);
        consumedEscape =
            !allowed || dismissible(owner) || owner === "editor" || owner === "board-popup";
        if (!allowed || event.repeat) return consume(event);
        if (dismissible(owner)) {
            consume(event);
            actions[owner]();
        }
    }
    const options = { capture: true, signal };
    window.addEventListener("pointerdown", activate, options);
    window.addEventListener("click", activate, options);
    window.addEventListener("keydown", handle, options);
    window.addEventListener(
        "keyup",
        (event) => {
            if (event.key === "Escape" && cover.held) release(event);
        },
        options,
    );
    window.addEventListener("blur", release, { signal });
    return cover.set;
}

function bindCommandEvents(signal: AbortSignal, current: () => InteractionState) {
    for (const action of Object.keys(commandEvents) as (keyof typeof commandEvents)[]) {
        document.addEventListener(
            commandEvents[action],
            (event) => {
                if (!decideInteraction(current(), action).allowed) event.preventDefault();
            },
            { capture: true, signal },
        );
    }
    signal.addEventListener(
        "abort",
        () => document.documentElement?.dispatchEvent(new Event(stopCommands)),
        { once: true },
    );
}

export function sidebarInputBoundary(container: HTMLElement) {
    const root = container.shadowRoot;
    if (!root) return;
    container.setAttribute("data-codex-character-input-boundary", "");
    const boundaries = new AbortController();
    container.addEventListener(
        "keydown",
        (event) => {
            if (container.hasAttribute(escapeBoundary)) containEscape(event);
        },
        { signal: boundaries.signal },
    );
    root.addEventListener(
        "beforetoggle",
        () =>
            queueMicrotask(() => {
                if (!boundaries.signal.aborted)
                    container.toggleAttribute(
                        escapeBoundary,
                        !!root.querySelector(`dialog[open],${openPopup}`),
                    );
            }),
        { capture: true, signal: boundaries.signal },
    );
    return () => {
        boundaries.abort();
        container.removeAttribute(escapeBoundary);
        container.removeAttribute("data-codex-character-input-boundary");
    };
}

export function containEscape(event: KeyboardEvent) {
    if (event.key === "Escape") event.stopPropagation();
}

function useEscapeBoundary(signal: AbortSignal) {
    let covered = false;
    let held = false;
    let owned: Element | undefined;
    function syncBoundary() {
        if ((covered || held) && !signal.aborted) {
            const root = document.documentElement;
            if (!root.hasAttribute(escapeBoundary)) {
                root.setAttribute(escapeBoundary, "");
                owned = root;
            }
        } else {
            if (owned?.getAttribute(escapeBoundary) === "") owned.removeAttribute(escapeBoundary);
            owned = undefined;
        }
    }
    signal.addEventListener("abort", syncBoundary, { once: true });
    return {
        get held() {
            return held;
        },
        hold(keyDown: boolean) {
            held = keyDown;
            syncBoundary();
        },
        set(open: boolean) {
            covered = open;
            syncBoundary();
        },
    };
}

export function consume(event: Event) {
    event.preventDefault();
    event.stopImmediatePropagation();
}
