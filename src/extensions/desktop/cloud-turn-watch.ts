import { isUuid } from "./identity.js";

const transcript =
    '[data-thread-find-target="conversation"]:not([data-app-shell-focus-area="right-panel"] *)';
const activeTurn = '[data-turn-key]:has([data-talvt-turn-state="in_progress"])';

export function observeCloudTurn(surface: HTMLElement, notify: (turnId: string) => void) {
    let last: string | undefined;
    const publish = () => {
        const turns = surface.querySelector(transcript)?.querySelectorAll(activeTurn);
        const id = turns?.item(turns.length - 1)?.getAttribute("data-turn-key");
        if (!isUuid(id) || id === last) return;
        last = id;
        notify(id);
    };
    const observer = new MutationObserver(publish);
    observer.observe(surface, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-turn-key", "data-talvt-turn-state"],
    });
    publish();
    return () => observer.disconnect();
}
