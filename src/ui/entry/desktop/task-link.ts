import { onBeforeUnmount, onMounted, type Ref, shallowRef, watch } from "vue";
import { type BoardSession, sessionVisitKey } from "../../session";
import { matchesSession } from "../../session-changes";
import { createSessionLinkCopy } from "../../session-link";

export function taskLinkUrl(card: BoardSession) {
    const link = card.sessionLink;
    return !card.archived && link && "url" in link ? link.url : undefined;
}

export function useTaskLinks(
    root: Readonly<Ref<HTMLElement | null>>,
    sessions: () => BoardSession[] | undefined,
    accountScope: () => string | undefined,
) {
    const lifetime = new AbortController();
    const links = shallowRef<ReturnType<typeof createSessionLinkCopy>>();
    onMounted(() => {
        if (root.value) links.value = createSessionLinkCopy(root.value, lifetime.signal);
    });
    onBeforeUnmount(() => lifetime.abort());
    watch(sessions, () => links.value?.update(), { flush: "sync" });

    function copy(card: BoardSession) {
        const url = taskLinkUrl(card);
        const current = () =>
            !!card.accountScope &&
            accountScope() === card.accountScope &&
            !!sessions()?.some((row) => matchesSession(card, row) && taskLinkUrl(row) === url);
        if (url && current()) void links.value?.copy(sessionVisitKey(card), url, current);
    }
    function copied(card: BoardSession) {
        const last = links.value?.copied.value;
        return last?.id === sessionVisitKey(card) && last.url === taskLinkUrl(card);
    }
    return { copy, copied };
}
