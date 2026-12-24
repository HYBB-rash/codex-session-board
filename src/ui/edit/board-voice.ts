import { computed, ref, shallowRef, watch } from "vue";
import type { Dictate, desktopDictation } from "../../extensions/desktop/sticky-dictation";
import { type BoardSession, sessionRevision } from "../session";
import { stickyIdentity } from "../shared/card/sticky-preferences";

export interface DictationShortcut {
    readonly event: MouseEvent;
    readonly run: Dictate;
}

export type OpenDictation = typeof desktopDictation;
interface Grant {
    readonly number: number;
    readonly run: Dictate;
}
export type BoardDictation = (card: BoardSession) => Grant | undefined;

export function microphoneKey(card: BoardSession, grant: Grant) {
    return JSON.stringify([
        grant.number,
        stickyIdentity(card),
        card.accessId,
        sessionRevision(card),
        card.automaticState,
        card.canDefer,
        card.cloudManaged,
    ]);
}

export function createBoardDictation(
    open: OpenDictation | undefined,
    owner: () => string | undefined,
    signal: AbortSignal,
): BoardDictation {
    if (!open) return () => undefined;
    const visible = ref(!document.hidden);
    const show = () => {
        visible.value = !document.hidden;
    };
    const hide = () => {
        visible.value = false;
    };
    document.addEventListener("visibilitychange", show, { signal });
    window.addEventListener("pageshow", show, { signal });
    window.addEventListener("pagehide", hide, { signal });
    window.addEventListener("beforeunload", hide, { signal });
    const scope = computed(() => (visible.value ? owner() : undefined));
    const grant = shallowRef<Grant>();
    let generation = 0;
    const stop = watch(
        scope,
        (accountScope, _, cleanup) => {
            if (!accountScope) return;
            const probe = new AbortController();
            cleanup(() => {
                probe.abort();
                grant.value = undefined;
            });
            const update = (next?: Dictate) => {
                if (probe.signal.aborted || grant.value?.run === next) return;
                grant.value = next ? { number: ++generation, run: next } : undefined;
            };
            void open({ accountScope, signal: probe.signal, update }).catch(() => update());
        },
        { flush: "sync", immediate: true },
    );
    signal.addEventListener("abort", () => stop(), { once: true });
    return (card) =>
        card.accountScope && card.accountScope === scope.value ? grant.value : undefined;
}
