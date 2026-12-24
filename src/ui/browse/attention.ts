import type { BoardSnapshot } from "../controller";
import type { BoardSession } from "../session";
import { confirmedSidebarProject, projectScope } from "./sidebar-scope.js";

export const dailyProject = "daily";
export type Attention = { review: number; blocked: number };

type AttentionIndex = {
    counts: ReadonlyMap<string, Attention>;
    daily: ReadonlySet<string>;
    outside(project: string): Attention;
};

function currentSession(card: BoardSession) {
    if (card.presence === "cachedUnknown" || card.catalogCurrent === false) return false;
    if (card.cloudSource) return card.cloudSource === "work" && card.source !== "codex";
    return (
        card.source !== "cloud" &&
        card.presence === "present" &&
        card.catalogCurrent === true &&
        card.canOpen !== false
    );
}

export function confirmedBoardProject(session: BoardSession) {
    if (!currentSession(session)) return;
    const id = confirmedSidebarProject(session);
    if (id === null) return dailyProject;
    return id ? projectScope(id) : undefined;
}

function belongsToSnapshot(card: BoardSession, snapshot: BoardSnapshot) {
    return (
        card.id &&
        !card.archived &&
        card.accountScope === snapshot.accountScope &&
        (!card.cloudSource || snapshot.cloudEnabled !== false) &&
        currentSession(card)
    );
}

function activePlacements(snapshot: BoardSnapshot) {
    const placements = new Map<
        string,
        { state: BoardSession["state"]; project: string | undefined }
    >();
    if (snapshot.offline || !snapshot.accountScope) return placements;
    for (const card of snapshot.sessions) {
        if (!belongsToSnapshot(card, snapshot)) continue;
        const project = confirmedBoardProject(card);
        const previous = placements.get(card.id);
        if (!previous) placements.set(card.id, { state: card.state, project });
        else {
            if (previous.state !== card.state) previous.state = null;
            if (previous.project !== project) previous.project = undefined;
        }
    }
    return placements;
}

const empty = (): Attention => ({ review: 0, blocked: 0 });

export function boardAttention(snapshot: BoardSnapshot): AttentionIndex {
    const counts = new Map<string, Attention>();
    const confirmed = empty();
    const daily = new Set<string>();
    function increment(key: string, state: keyof Attention) {
        const count = counts.get(key) ?? empty();
        count[state]++;
        counts.set(key, count);
    }
    for (const [id, { state, project }] of activePlacements(snapshot)) {
        if (project === dailyProject) daily.add(id);
        if ((state !== "review" && state !== "blocked") || !Object.hasOwn(snapshot.states, state))
            continue;
        increment("all", state);
        if (project) {
            increment(project, state);
            confirmed[state]++;
        }
    }
    return {
        daily,
        counts,
        outside(project: string): Attention {
            if (project === "all") return empty();
            const inside = counts.get(project) ?? empty();
            return {
                review: confirmed.review - inside.review,
                blocked: confirmed.blocked - inside.blocked,
            };
        },
    };
}
