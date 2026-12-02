import { isRecord } from "../../runtime/registry.js";
import type { HostConnection } from "../desktop/connection.js";
import { sameSelection, type TodoSelection } from "./types.js";

interface Observation {
    selection?: TodoSelection;
    started?: string;
    ambiguous?: boolean;
}

function setting(state: Observation, raw: unknown) {
    const { model, serviceTier } = isRecord(raw) ? raw : {};
    if (typeof model !== "string" || !model || typeof serviceTier !== "string" || !serviceTier) {
        state.ambiguous = true;
        return;
    }
    const previous = state.selection;
    const selection = { model, serviceTier };
    if (previous && sameSelection(previous, selection)) return;
    if (previous || state.started) state.ambiguous = true;
    else state.selection = selection;
}

function observedTurn(state: Observation, raw: unknown, started: boolean) {
    const { id } = isRecord(raw) ? raw : {};
    if (typeof id !== "string" || !id || (state.started && state.started !== id)) {
        state.ambiguous = true;
        return;
    }
    if (started) state.started = id;
    else if (!state.started) state.ambiguous = true;
}

const observationKey = ({ hostId, epoch }: HostConnection, threadId: string) =>
    JSON.stringify([hostId, epoch, threadId]);

export function createFirstTurnObservations() {
    const pending = new Map<string, Observation>();

    function begin(connection: HostConnection, threadId: string) {
        const key = observationKey(connection, threadId);
        const state: Observation = { ambiguous: pending.has(key) };
        pending.set(key, state);
        const cancel = () => {
            if (pending.get(key) === state) pending.delete(key);
        };
        return {
            finish(turnId: string | null) {
                const current = pending.get(key) === state;
                cancel();
                return current && !state.ambiguous && turnId && state.started === turnId
                    ? state.selection
                    : undefined;
            },
            cancel,
        };
    }

    function notice(connection: HostConnection, method: string, params: unknown) {
        if (!pending.size || !isRecord(params)) return;
        const { threadId, threadSettings, turn } = params;
        if (typeof threadId !== "string") return;
        const state = pending.get(observationKey(connection, threadId));
        if (!state || state.ambiguous) return;
        if (method === "thread/settings/updated") setting(state, threadSettings);
        else if (method === "turn/started" || method === "turn/completed")
            observedTurn(state, turn, method === "turn/started");
    }

    return { begin, notice, clear: () => pending.clear() };
}
