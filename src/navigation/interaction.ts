export interface InteractionState {
    surface: "native" | "board" | "drawer" | "conversation" | "focus";
    edit?: "inline" | "editor" | "saving";
    popup?: "native-popup" | "board-popup";
}

export type Interaction =
    | "escape"
    | "switch-mode"
    | "collapse"
    | "open-conversation"
    | "close-conversation"
    | "toggle-focus"
    | "native-search"
    | "native-navigation";

export type InteractionDecision = {
    owner: NonNullable<InteractionState[keyof InteractionState]>;
    allowed: boolean;
};

export function decideInteraction(
    { surface, edit, popup }: InteractionState,
    action: Interaction,
): InteractionDecision {
    const conversation = surface === "focus" || surface === "conversation";
    const board = surface === "drawer" || surface === "board";
    if (action === "escape") {
        const owner = popup ?? edit ?? surface;
        return { owner, allowed: owner !== "saving" };
    }
    if (edit) return { owner: edit, allowed: false };
    switch (action) {
        case "switch-mode":
            return conversation
                ? { owner: surface, allowed: false }
                : { owner: "native", allowed: true };
        case "collapse":
        case "open-conversation":
            return { owner: surface, allowed: board };
        case "close-conversation":
            return { owner: surface, allowed: surface === "conversation" };
        case "toggle-focus":
            return { owner: surface, allowed: conversation };
        case "native-search":
        case "native-navigation":
            if (popup === "board-popup") return { owner: popup, allowed: false };
            return board ? { owner: surface, allowed: false } : { owner: "native", allowed: true };
    }
}
