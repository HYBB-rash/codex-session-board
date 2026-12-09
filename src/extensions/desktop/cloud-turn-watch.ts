import type { CloudTurnHint } from "../cloud-activity.js";
import { isUuid } from "./identity.js";

const transcript =
    '[data-thread-find-target="conversation"]:not([data-app-shell-focus-area="right-panel"] *)';
const activeTurn = '[data-turn-key]:has([data-talvt-turn-state="in_progress"])';

export function observeCloudTurn(surface: HTMLElement, notify: (hint: CloudTurnHint) => void) {
    let last: CloudTurnHint | undefined;
    const publish = () => {
        const view = surface.querySelector(transcript);
        if (!view) return;
        const turns = view.querySelectorAll(activeTurn);
        const id = turns.item(turns.length - 1)?.getAttribute("data-turn-key");
        if (isUuid(id) && id !== last?.turnId) {
            last = { turnId: id, terminal: false };
            notify(last);
            return;
        }
        if (!last || last.terminal || id === last.turnId) return;
        const turn = view.querySelector(`[data-turn-key="${last.turnId}"]`);
        const cancelled = turn?.querySelector('[data-talvt-turn-state="cancelled"]');
        const complete =
            turn?.querySelector('[data-talvt-turn-state="complete"]') &&
            turn.querySelector("[data-final-response]");
        if (cancelled || complete) {
            last = { ...last, terminal: true };
            notify(last);
        }
    };
    const observer = new MutationObserver(publish);
    observer.observe(surface, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-turn-key", "data-talvt-turn-state", "data-final-response"],
    });
    publish();
    return () => observer.disconnect();
}
