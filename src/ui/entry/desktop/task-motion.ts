import { onUpdated, type Ref, watch } from "vue";
import type { BoardSession } from "../../session";
import { matchesSession } from "../../session-changes";
import { motionEnabled, settleRow } from "../../session-motion";

type Item = { card: BoardSession; progressCode: string | undefined };
type Groups = ReadonlyArray<{ sessions: Item[] }>;

function movingSessions(groups: Groups, previous: Groups) {
    const current = new Map(
        groups.flatMap((group) => group.sessions.map(({ card }) => [card.id, card] as const)),
    );
    const matching = new Set<string>();
    let moved = false;
    for (const { card, progressCode } of previous.flatMap((group) => group.sessions)) {
        const next = current.get(card.id);
        if (!next && progressCode) moved = true;
        if (!next || !matchesSession(card, next)) continue;
        if (card.state !== next.state) moved = true;
        matching.add(card.id);
    }
    return moved && matching.size ? matching : undefined;
}

function visibleRows(list: HTMLElement, ids: Set<string>) {
    const rows = new Map<string, HTMLElement>();
    for (const title of list.querySelectorAll("[data-task-id]")) {
        const id = title.getAttribute("data-task-id");
        const row = title.closest("li");
        if (id && ids.has(id) && row?.checkVisibility()) rows.set(id, row);
    }
    return rows;
}

export function useTaskMotion(
    list: Readonly<Ref<HTMLElement | null>>,
    groups: Readonly<Ref<Groups>>,
) {
    let positions: Map<string, DOMRect> | undefined;
    watch(groups, (current, previous) => {
        positions = undefined;
        if (!list.value?.checkVisibility({ visibilityProperty: true }) || !motionEnabled()) return;
        const moved = movingSessions(current, previous);
        if (!moved) return;
        positions = new Map();
        for (const [id, row] of visibleRows(list.value, moved))
            positions.set(id, row.getBoundingClientRect());
    });
    onUpdated(() => {
        const before = positions;
        positions = undefined;
        if (!before || !list.value?.checkVisibility({ visibilityProperty: true })) return;
        for (const [id, row] of visibleRows(list.value, new Set(before.keys())))
            settleRow(row, before.get(id));
    });
}
