import type { CloudTurnHint } from "../cloud-activity.js";
import { isUuid } from "./identity.js";

const transcript =
    '[data-thread-find-target="conversation"]:not([data-app-shell-focus-area="right-panel"] *)';
const activeTurn = '[data-turn-key]:has([data-talvt-turn-state="in_progress"])';
const userTurn = "[data-turn-key]:has([data-user-message-bubble])";
const completeTurn = '[data-talvt-turn-state="complete"]';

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
        (turn?.querySelector(completeTurn) && turn.querySelector("[data-final-response]"))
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
    const completedAppend = appended && runningId !== userId && Boolean(terminalTurn(user));
    const startedAppend =
        appended && !completedAppend && !user?.querySelector("[data-final-response]");
    const hintedId = startedAppend ? userId : precedes(running, user) ? undefined : runningId;
    return { userId, runningId, hintedId, completedAppend };
}

export function observeCloudTurn(
    surface: Element,
    notify: (hint: CloudTurnHint) => void,
    inspectCompletion?: (turnId: string, previouslyRunning?: true) => void,
) {
    let last: CloudTurnHint | undefined;
    let latestUserId: string | undefined;
    let watchedRunning: string | undefined;
    function observeFinish(view: Element, runningId: string | null | undefined) {
        if (!last || last.terminal || runningId === last.turnId) return;
        const turn = view.querySelector(`[data-turn-key="${last.turnId}"]`);
        if (terminalTurn(turn)) {
            last = { ...last, terminal: true };
            notify(last);
        } else if (last.turnId === watchedRunning && turn?.querySelector(completeTurn)) {
            watchedRunning = undefined;
            inspectCompletion?.(last.turnId, true);
        }
    }
    const publish = () => {
        const view = surface.querySelector(transcript);
        if (!view) return;
        const { userId, runningId, hintedId, completedAppend } = transcriptTurns(
            view,
            latestUserId,
        );
        if (isUuid(userId)) latestUserId = userId;
        if (isUuid(runningId)) watchedRunning = runningId;
        if (completedAppend && isUuid(userId) && userId !== last?.turnId) {
            inspectCompletion?.(userId);
            return;
        }
        if (isUuid(hintedId) && hintedId !== last?.turnId) {
            last = { turnId: hintedId, terminal: false };
            notify(last);
            return;
        }
        observeFinish(view, runningId);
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
