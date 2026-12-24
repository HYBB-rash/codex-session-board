import { onBeforeUnmount, type Ref, shallowRef, watch } from "vue";
import { sidebarDetached } from "../../../sidebar/contract";
import { type BoardSession, sessionVisitKey } from "../../session";

type Group = { label: string; sessions: { card: BoardSession }[] };
type Slots = { tracks: string; positions: Map<string, number> };

export function useTaskLayout(
    root: Readonly<Ref<HTMLElement | null>>,
    groups: Readonly<Ref<Group[]>>,
    dragged: Readonly<Ref<BoardSession | undefined>>,
) {
    let gesture: AbortController | undefined;
    const slots = shallowRef<Map<string, Slots>>();

    watch(groups, (_, previous) => {
        if (!gesture || slots.value || !root.value) return;
        const sections = root.value.querySelectorAll(".task-group");
        const layout = new Map<string, Slots>();
        for (const [index, group] of previous.entries()) {
            const list = sections[index]?.querySelector(".task-list");
            const tracks = list ? getComputedStyle(list).gridTemplateRows : "none";
            const positions = new Map(
                group.sessions.map(({ card }, i) => [sessionVisitKey(card), i + 1]),
            );
            layout.set(group.label, { tracks, positions });
        }
        slots.value = layout;
    });

    function release() {
        gesture?.abort();
        gesture = undefined;
        slots.value = undefined;
    }

    function hold(event?: PointerEvent) {
        if (event && (event.button !== 0 || !event.isPrimary)) return;
        release();
        gesture = new AbortController();
        const { signal } = gesture;
        const finish = (up: PointerEvent) => {
            if (up.pointerId !== event?.pointerId || dragged.value) return;
            window.setTimeout(() => {
                if (!signal.aborted && !dragged.value) release();
            }, 0);
        };
        window.addEventListener("pointerup", finish, { capture: true, signal });
        window.addEventListener("pointercancel", finish, { capture: true, signal });
        window.addEventListener("blur", release, { signal });
        const tree = root.value?.getRootNode();
        if (tree instanceof ShadowRoot)
            tree.host.addEventListener(sidebarDetached, release, { signal });
    }

    watch(
        dragged,
        (card) => {
            if (!card) release();
            else if (!gesture) hold();
        },
        { flush: "sync" },
    );
    onBeforeUnmount(release);

    function tracks(label: string) {
        const rows = slots.value?.get(label)?.tracks;
        return rows && rows !== "none" ? { gridTemplateRows: rows } : undefined;
    }

    function row(label: string, card: BoardSession) {
        if (!slots.value) return;
        const gridRow = slots.value.get(label)?.positions.get(sessionVisitKey(card));
        return gridRow ? { gridRow } : { display: "none" };
    }

    return { hold, release, tracks, row };
}
