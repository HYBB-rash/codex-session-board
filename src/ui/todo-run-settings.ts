import { errorText } from "../error-text.js";
import {
    selectedRunModel,
    selectionIssue,
    type TodoRunOptions,
    todoSpeedName,
} from "../extensions/todo/selection.js";
import type { TodoCard } from "../extensions/todo/service.js";
import {
    newRunOperation,
    type TodoRunRequest,
    type TodoRunVersion,
    type TodoSelection,
} from "../extensions/todo/types.js";
import type { BoardRequest } from "./controller";

const follow: TodoSelection = { model: null, serviceTier: null };
const unknown: TodoRunOptions = { models: [], defaults: follow, warning: null };
type Field = keyof TodoSelection;

export interface RunOption {
    id: string | null;
    name: string;
}

interface CardState {
    version: TodoRunVersion;
    connectionEpoch: number | undefined;
    selection: TodoSelection;
    edited?: boolean;
    options?: TodoRunOptions;
    reading?: Promise<void>;
    attempted?: TodoRunRequest;
}

function versionOf({ id, hostId, revision, sequence, accountScope, storeId }: TodoCard) {
    return { id, hostId, revision, sequence, accountScope, storeId };
}

const versionKey = (card: TodoCard) => JSON.stringify(versionOf(card));

function clearOptions(state: CardState) {
    delete state.options;
    delete state.reading;
}

function fieldValue(options: TodoRunOptions, selected: TodoSelection, field: Field) {
    const model = selectedRunModel(options, selected.model);
    if (field === "model") return model?.name ?? selected.model;
    const speed = selected.serviceTier ?? model?.defaultServiceTier;
    if (!speed) return null;
    return model?.speeds.find(({ id }) => id === speed)?.name ?? todoSpeedName(speed);
}

function choices(options: TodoRunOptions, selection: TodoSelection, field: Field): RunOption[] {
    const inherited = fieldValue(options, { ...selection, [field]: null }, field);
    const first = { id: null, name: inherited ? `跟随主机 · ${inherited}` : "跟随主机" };
    const model = selectedRunModel(options, selection.model);
    return [first, ...(field === "model" ? options.models : (model?.speeds ?? []))];
}

export function createTodoRunSettings(request: BoardRequest, render: () => void) {
    const states = new Map<string, CardState>();

    function stateFor(card: TodoCard) {
        const key = versionKey(card);
        let state = states.get(key);
        if (!state) {
            state = {
                version: versionOf(card),
                connectionEpoch: card.connectionEpoch,
                selection: card.selection ?? follow,
            };
            states.set(key, state);
        }
        return state;
    }

    function load(state: CardState, key: string) {
        if (state.reading) return;
        const reading = request("/api/todo/options", state.version)
            .then((options) => options as TodoRunOptions)
            .catch((error: unknown) => ({
                ...unknown,
                warning: `${errorText(error)}，请刷新或跟随主机`,
            }))
            .then((options) => {
                if (states.get(key) !== state || state.reading !== reading) return;
                delete state.reading;
                state.options = options;
                render();
            });
        state.reading = reading;
    }

    function view(card: TodoCard, online: boolean) {
        const key = versionKey(card);
        const state = stateFor(card);
        const bound = Boolean(card.accountScope && card.storeId);
        if (bound && online && !state.options) load(state, key);
        const options = state.options ?? unknown;
        const selection = state.selection;
        const issue = !bound
            ? "请重连目标主机并刷新 TODO"
            : !state.options
              ? "正在读取目标主机的运行设置"
              : selectionIssue(options, selection, card.effort ?? null);
        return {
            key,
            selection,
            issue,
            warning: options.warning,
            label: (field: Field) => fieldValue(options, selection, field) ?? "跟随主机",
            items: (field: Field) => choices(options, selection, field),
            disabled: !bound || !online || !state.options,
            choose(field: Field, value: string | null) {
                if (states.get(key) !== state || !online || selection[field] === value) return;
                state.selection = { ...state.selection, [field]: value };
                state.edited = true;
                render();
            },
        };
    }

    function submission(card: TodoCard) {
        const state = stateFor(card);
        if (!state.options || selectionIssue(state.options, state.selection, card.effort ?? null))
            return;
        const previous = state.attempted?.selection;
        if (
            previous?.model !== state.selection.model ||
            previous.serviceTier !== state.selection.serviceTier
        )
            state.attempted = {
                ...state.version,
                selection: state.selection,
                operation: newRunOperation(state.version.sequence),
            };
        state.edited = false;
        return state.attempted;
    }

    function update(cards: TodoCard[], connected: (host: string) => boolean) {
        const current = new Map(cards.map((card) => [versionKey(card), card]));
        let staleDraft = false;
        for (const [key, state] of states) {
            const card = current.get(key);
            if (!card) {
                states.delete(key);
                staleDraft ||= Boolean(state.edited);
            } else if (
                card.offline ||
                !connected(card.hostId) ||
                card.connectionEpoch !== state.connectionEpoch
            ) {
                state.connectionEpoch = card.connectionEpoch;
                clearOptions(state);
            }
        }
        return staleDraft;
    }

    function reset() {
        for (const [key, state] of states) {
            if (!state.attempted) states.delete(key);
            else {
                state.selection = state.attempted.selection;
                clearOptions(state);
                state.edited = false;
            }
        }
    }

    function invalidateOptions(card: TodoCard) {
        const state = states.get(versionKey(card));
        if (state) clearOptions(state);
    }

    return { view, submission, update, reset, invalidateOptions };
}

export type TodoRunSettings = ReturnType<ReturnType<typeof createTodoRunSettings>["view"]>;
