import type { HostId, LogicalSectionId, SidebarContext, Thread } from "./desktop/connection.js";

export const boardStates = ["in_progress", "review", "deferred", "blocked"] as const;
export type BoardState = (typeof boardStates)[number];

export const legacySectionNames = {
    in_progress: "进行中",
    review: "待审阅",
    deferred: "待处理",
    blocked: "已阻塞",
} as const satisfies Record<BoardState, string>;

export type HistoricalPlacement = BoardState | "unknown" | "completed";
export type BoardMode = "four";
export const oldArchiveSection = "待归档";

export const cachedCardAccess = { readOnly: true, canOpen: false, canArchive: false } as const;
export const cachedCardPresence = { catalogCurrent: false, presence: "cachedUnknown" } as const;

export function migratedState<T>(state: T): Exclude<T, "to_archive"> | "review" {
    return state === "to_archive" ? "review" : (state as Exclude<T, "to_archive">);
}

export function activePlacement(state: unknown): BoardState | null {
    return boardStates.find((key) => key === state) ?? null;
}

export function visibleStates(_mode: BoardMode): Record<BoardState, string> {
    return { ...legacySectionNames };
}

export function uniqueSection(context: SidebarContext, name: string, host?: HostId) {
    const [section, duplicate] = context.sections.filter((candidate) => candidate.name === name);
    if (!section || duplicate) return undefined;
    if (host === undefined) return section;
    const replica = section.hostSectionIds?.[host];
    return replica &&
        context.sections.some(
            (other) => other !== section && other.hostSectionIds?.[host] === replica,
        )
        ? undefined
        : section;
}

export function sectionFor(
    context: SidebarContext,
    state: BoardState,
    host?: HostId,
): LogicalSectionId | null {
    return uniqueSection(context, legacySectionNames[state], host)?.id ?? null;
}

export function sectionBindings(context: SidebarContext, host: HostId, _mode: BoardMode) {
    const candidates = boardStates.map((state) => ({
        state,
        label: legacySectionNames[state],
        sectionId: uniqueSection(
            context,
            legacySectionNames[state],
            state === "deferred" ? host : undefined,
        )?.hostSectionIds?.[host],
    }));
    const duplicates = new Set(
        candidates
            .map(({ sectionId }) => sectionId)
            .filter((id, index, ids) => id && ids.indexOf(id) !== index),
    );
    return candidates.flatMap(({ state, label, sectionId }) =>
        sectionId && !duplicates.has(sectionId) ? [{ state, label, sectionId }] : [],
    );
}

export interface Placement {
    sectionId: LogicalSectionId | null;
    version: string;
    managed: boolean;
}

export interface CardRevision {
    version: number;
    inputVersion: number;
    sectionVersion: string | null;
}

export function sameCardRevision(left: CardRevision, right: CardRevision): boolean {
    return (
        left.version === right.version &&
        left.inputVersion === right.inputVersion &&
        left.sectionVersion === right.sectionVersion
    );
}

export function placement(context: SidebarContext, host: HostId, thread: Thread): Placement {
    const replica = thread.section?.id ?? null;
    const matches =
        replica === null
            ? []
            : context.sections.filter(({ hostSectionIds }) => hostSectionIds?.[host] === replica);
    const logical = matches.find(({ name }) => name !== legacySectionNames.deferred) ?? matches[0];
    return {
        sectionId: logical?.id ?? null,
        version: JSON.stringify([replica, logical?.id ?? null, thread.sectionEnteredAt]),
        managed:
            replica === null ||
            (logical !== undefined &&
                (logical.name === oldArchiveSection ||
                    Object.values(legacySectionNames).some((label) => label === logical.name))),
    };
}

export function presentState(
    context: SidebarContext,
    position: Placement,
    _mode: BoardMode,
): BoardState | null {
    const name = context.sections.find(({ id }) => id === position.sectionId)?.name;
    if (name === oldArchiveSection) return "review";
    return boardStates.find((key) => legacySectionNames[key] === name) ?? null;
}
