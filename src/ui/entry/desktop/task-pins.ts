import { nextTick, onBeforeUnmount, shallowRef, triggerRef } from "vue";
import { isCloudState } from "../../../extensions/session-intent";
import type { LiveText } from "../../../i18n/core";
import { sidebarText } from "../../../i18n/sidebar";
import type { TaskSidebarBoard } from "../../../runtime/board/task-sidebar";
import { type BoardSession, isCurrentBoardSession, sessionPreferenceKey } from "../../session";
import { matchesSession } from "../../session-changes";
import { tryBrowserStorage } from "../../shared/browser-storage";

const prefix = "codex-enhancer.sidebar.pin.v1:";
type Snapshot = ReturnType<TaskSidebarBoard["snapshot"]>;

function pinKey(card: BoardSession, snapshot: Snapshot | undefined) {
    if (
        !snapshot?.accountScope ||
        snapshot.offline ||
        snapshot.accountScope !== card.accountScope ||
        !card.id ||
        !card.threadId ||
        !card.accessId ||
        card.archived ||
        !card.canOpen ||
        !isCurrentBoardSession(card) ||
        !isCloudState(card.state)
    )
        return;
    if (card.cloudSource ? card.source !== "cloud" : card.source !== "codex" || !card.hostId)
        return;
    return prefix + sessionPreferenceKey(card);
}

export function useTaskPins(
    board: TaskSidebarBoard,
    snapshot: () => Snapshot | undefined,
    feedback: (card: BoardSession, message: LiveText) => void,
) {
    const cache = shallowRef(new Map<string, number>());
    let last = 0;
    function invalidate({ key }: StorageEvent) {
        if (key === null) cache.value.clear();
        else if (!cache.value.delete(key)) return;
        triggerRef(cache);
    }
    window.addEventListener("storage", invalidate);
    onBeforeUnmount(() => window.removeEventListener("storage", invalidate));

    function rank(card: BoardSession) {
        const key = pinKey(card, snapshot());
        if (!key) return;
        if (!cache.value.has(key)) {
            const value = Number(tryBrowserStorage(() => localStorage.getItem(key)));
            const stamp =
                Number.isSafeInteger(value) && value > 0 && value < 8640000000000000 ? value : 0;
            cache.value.set(key, stamp);
            last = Math.max(last, stamp);
        }
        return cache.value.get(key);
    }

    function toggle(card: BoardSession, event: MouseEvent) {
        const button = event.currentTarget as HTMLButtonElement;
        const latest = snapshot();
        const current = latest?.sessions.find((row) => matchesSession(card, row));
        if (
            !button.isConnected ||
            event.detail > 1 ||
            !current ||
            !current.accountScope ||
            board.accountScope() !== current.accountScope ||
            (current.cloudSource && !board.cloudEnabled(current.accountScope))
        )
            return;
        const key = pinKey(current, latest);
        if (!key) return;
        const stamp = rank(current) ? 0 : Math.max(last + 1, Date.now());
        if (stamp) last = stamp;
        cache.value.set(key, stamp);
        triggerRef(cache);
        const saved = tryBrowserStorage(() => {
            if (stamp) localStorage.setItem(key, String(stamp));
            else localStorage.removeItem(key);
            return true;
        });
        if (!saved) feedback(card, () => sidebarText("temporaryPin"));
        if (button.matches(":focus-visible"))
            void nextTick(() => {
                if (button.isConnected && document.activeElement === document.body) button.focus();
            });
    }

    return { rank, toggle };
}
