import type { CloudTurnHint } from "../cloud-activity.js";
import { isUuid } from "./identity.js";

const transcript =
    '[data-thread-find-target="conversation"]:not([data-app-shell-focus-area="right-panel"] *)';
const activeTurn = '[data-turn-key]:has([data-talvt-turn-state="in_progress"])';
const userTurn = "[data-turn-key]:has([data-user-message-bubble])";

function latestTurn(view: Element, selector: string) {
    const turns = view.querySelectorAll(selector);
    return turns.item(turns.length - 1);
}

function precedes(earlier: Element | null, later: Element | null) {
    return (
        earlier !== null &&
        later !== null &&
        (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    );
}

function terminalTurn(turn: Element | null) {
    return (
        turn?.querySelector('[data-talvt-turn-state="cancelled"]') ||
        (turn?.querySelector('[data-talvt-turn-state="complete"]') &&
            turn.querySelector("[data-final-response]"))
    );
}

function transcriptTurns(view: Element, previousUserId?: string) {
    const user = latestTurn(view, userTurn);
    const userId = user?.getAttribute("data-turn-key");
    const previous = previousUserId
        ? view.querySelector(`[data-turn-key="${previousUserId}"]`)
        : null;
    const appended = precedes(previous, user);
    const running = latestTurn(view, activeTurn);
    const runningId = running?.getAttribute("data-turn-key");
    const hintedId = appended ? userId : precedes(running, user) ? undefined : runningId;
    const fastCompletion = appended && runningId !== userId && Boolean(terminalTurn(user));
    return { userId, runningId, hintedId, fastCompletion };
}

export function observeCloudTurn(surface: Element, notify: (hint: CloudTurnHint) => void) {
    let last: CloudTurnHint | undefined;
    let latestUserId: string | undefined;
    const publish = () => {
        const view = surface.querySelector(transcript);
        if (!view) return;
        const { userId, runningId, hintedId, fastCompletion } = transcriptTurns(view, latestUserId);
        if (isUuid(userId)) latestUserId = userId;
        if (isUuid(hintedId) && hintedId !== last?.turnId) {
            last = { turnId: hintedId, terminal: fastCompletion };
            notify(last);
            return;
        }
        if (!last || last.terminal || runningId === last.turnId) return;
        if (terminalTurn(view.querySelector(`[data-turn-key="${last.turnId}"]`))) {
            last = { ...last, terminal: true };
            notify(last);
        }
    };
    const observer = new MutationObserver(publish);
    observer.observe(surface, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
            "data-turn-key",
            "data-user-message-bubble",
            "data-talvt-turn-state",
            "data-final-response",
        ],
    });
    publish();
    return () => observer.disconnect();
}
