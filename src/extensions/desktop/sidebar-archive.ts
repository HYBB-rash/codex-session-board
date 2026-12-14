import { sidebarDetached } from "../../sidebar/contract.js";
import type { SidebarArchiveWrite } from "./cloud-mutation.js";
import { accountKey, type DesktopAccount } from "./identity.js";

type Request = SidebarArchiveWrite & DesktopAccount;
const selector = "[data-codex-enhancer-tasks][data-codex-enhancer-task-view]";
const eventType = (token: string) => `codex-enhancer:archive-${token}`;

function confirmation(request: Request) {
    const { generation, id, expectedOrigin, change } = request;
    const { turnId, messageId, state, endedAt } = change.turn;
    return JSON.stringify([
        accountKey(request),
        generation,
        id,
        expectedOrigin,
        change.updatedAt,
        turnId,
        messageId,
        state,
        endedAt,
    ]);
}

export function requireSidebarArchive(request: Request) {
    const [container, other] = document.querySelectorAll(selector);
    const challenge = new CustomEvent(eventType(request.sidebarArchive), {
        cancelable: true,
        detail: confirmation(request),
    });
    if (!container || other || container.dispatchEvent(challenge))
        throw new Error("侧栏已关闭或归档资格已变更");
}

export async function withSidebarArchive<T>(
    container: HTMLElement,
    request: Request,
    current: () => boolean,
    submit: () => Promise<T>,
) {
    const events = new AbortController();
    const options = { signal: events.signal };
    const expected = confirmation(request);
    const available = () =>
        container.isConnected &&
        container.matches(selector) &&
        !container.closest("[inert],[aria-hidden=true]") &&
        container.checkVisibility({ visibilityProperty: true }) &&
        current();
    if (!available()) throw new Error("侧栏已关闭或归档资格已变更");
    container.addEventListener(sidebarDetached, () => events.abort(), options);
    container.addEventListener(
        eventType(request.sidebarArchive),
        (event) => {
            if (event instanceof CustomEvent && event.detail === expected && available())
                event.preventDefault();
        },
        options,
    );
    try {
        return await submit();
    } finally {
        events.abort();
    }
}
