import { commandEvents, stopCommands } from "../extensions/desktop/mode-commands.js";
import { decideInteraction, type InteractionState } from "../navigation/interaction.js";

const escapeBoundary = "data-codex-escape-boundary";
const nativePopup = `dialog[open], [role=dialog][data-state=open], [role=menu][data-state=open],
    [role=listbox][data-state=open], [data-slot=popover-content][data-state=open]`;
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
        if (visible("[data-codex-enhancer-todo-submit][aria-busy=true]")) state.edit = "saving";
        else if (visible(nativeEditor)) state.edit = "inline";
    } else {
        const dialog = root?.querySelector("dialog[open]");
        if (dialog) state.edit = dialog.ariaBusy === "true" ? "saving" : "editor";
    }
    if (event?.key === "Escape" && (surface !== "native" || state.edit))
        identifyPopup(state, event, root);
    return state;
}

function identifyPopup(state: InteractionState, event: KeyboardEvent, root?: ShadowRoot | null) {
    const path = event.composedPath();
    const within = (selector: string) =>
        path.some((node) => node instanceof Element && node.matches(selector));
    if (
        root?.querySelector(":popover-open") ||
        (!state.edit && root?.querySelector("#reply-reader:not([hidden])")) ||
        within(".recent-bubble, [data-action=side-chat-activity][aria-expanded=true]")
    )
        state.popup = "board-popup";
    else if (
        visible(nativePopup) ||
        (!state.edit && within(`dialog, [role=dialog], [role=menu], [${escapeBoundary}]:not(html)`))
    )
        state.popup = "native-popup";
}

function shortcut(event: KeyboardEvent) {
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

export function bindInteractions(
    signal: AbortSignal,
    current: (event?: KeyboardEvent) => InteractionState,
    dismiss: Dismissals,
) {
    const cover = useEscapeBoundary(signal);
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
    function release() {
        cover.hold(false);
    }
    function handle(event: KeyboardEvent) {
        const action = shortcut(event);
        if (!action || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
        if (action === "escape" && cover.held && event.repeat) return consume(event);
        const { owner, allowed } = decideInteraction(current(event), action);
        if (!allowed) return consume(event);
        if (action !== "escape" || owner === "native") return;
        cover.hold(true);
        if (event.repeat) return consume(event);
        if (dismissible(owner)) {
            consume(event);
            dismiss[owner]();
        }
    }
    const options = { capture: true, signal };
    window.addEventListener("keydown", handle, options);
    window.addEventListener(
        "keyup",
        (event) => {
            if (event.key === "Escape" && cover.held) release();
        },
        options,
    );
    window.addEventListener("blur", release, { signal });
    return cover.set;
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
