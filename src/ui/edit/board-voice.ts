import { computed, ref, shallowRef, watch } from "vue";
import type { Dictate, desktopDictation } from "../../extensions/desktop/sticky-dictation";
import type { BoardSession } from "../session";

export interface DictationShortcut {
    readonly event: MouseEvent;
    readonly run: Dictate;
}

export type OpenDictation = typeof desktopDictation;
export type BoardDictation = (card: BoardSession) => Dictate | undefined;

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
    const run = shallowRef<Dictate>();
    const stop = watch(
        scope,
        (accountScope, _, cleanup) => {
            if (!accountScope) return;
            const probe = new AbortController();
            cleanup(() => {
                probe.abort();
                run.value = undefined;
            });
            const update = (next?: Dictate) => {
                if (!probe.signal.aborted) run.value = next;
            };
            void open({ accountScope, signal: probe.signal, update }).catch(() => update());
        },
        { flush: "sync", immediate: true },
    );
    signal.addEventListener("abort", () => stop(), { once: true });
    return (card) =>
        card.accountScope && card.accountScope === scope.value ? run.value : undefined;
}
