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
    sameSelection,
    type TodoRunRequest,
    type TodoRunVersion,
    type TodoSelection,
} from "../extensions/todo/types.js";
import type { BoardRequest } from "./controller";

const follow: TodoSelection = { model: null, serviceTier: null };
const unknown: TodoRunOptions = { models: [], defaults: follow, warning: null };
type Field = keyof TodoSelection;

interface CardState {
    version: TodoRunVersion;
    connectionEpoch: TodoCard["connectionEpoch"];
    selection: TodoSelection;
    edited?: boolean;
    optionRead?: { result?: TodoRunOptions };
    attempted?: TodoRunRequest;
}

function versionOf({ id, hostId, revision, sequence, accountScope, storeId }: TodoCard) {
    return { id, hostId, revision, sequence, accountScope, storeId };
}

const versionKey = (card: TodoCard) => JSON.stringify(versionOf(card));

function fieldOptions(options: TodoRunOptions, selection: TodoSelection, field: Field) {
    const selected = selection[field];
    const model = selectedRunModel(options, selection.model);
    const speeds = model?.speeds ?? [];
    const speedName = (id?: string | null) =>
        id ? (speeds.find((speed) => speed.id === id)?.name ?? todoSpeedName(id)) : undefined;
    const modelField = field === "model";
    const defaultSpeed = model?.defaultServiceTier;
    const inherited = modelField ? selectedRunModel(options, null)?.name : speedName(defaultSpeed);
    const value = modelField ? (model?.name ?? selected) : speedName(selected ?? defaultSpeed);
    return {
        selected,
        value: value ?? "跟随主机",
        items: [
            { id: null, name: inherited ? `跟随主机 · ${inherited}` : "跟随主机" },
            ...(modelField ? options.models : speeds),
        ],
    };
}

export function createTodoRunSettings(request: BoardRequest, render: () => void) {
    const states = new Map<string, CardState>();

    function stateFor(card: TodoCard, key = versionKey(card)) {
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
        const read: NonNullable<CardState["optionRead"]> = {};
        void request("/api/todo/options", state.version)
            .then((options) => options as TodoRunOptions)
            .catch((error: unknown) => ({
                ...unknown,
                warning: `${errorText(error)}，请刷新或跟随主机`,
            }))
            .then((options) => {
                if (states.get(key) !== state || state.optionRead !== read) return;
                read.result = options;
                render();
            });
        state.optionRead = read;
    }

    function view(card: TodoCard, online: boolean) {
        const key = versionKey(card);
        const state = stateFor(card, key);
        const bound = Boolean(card.accountScope && card.storeId);
        if (bound && online && !state.optionRead) load(state, key);
        const result = state.optionRead?.result;
        const options = result ?? unknown;
        const selection = state.selection;
        const issue = !bound
            ? "请重连目标主机并刷新 TODO"
            : !result
              ? "正在读取目标主机的运行设置"
              : selectionIssue(options, selection, card.effort ?? null);
        return {
            key,
            issue,
            warning: options.warning,
            field: (field: Field) => fieldOptions(options, selection, field),
            disabled: !bound || !online || !result,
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
        const options = state.optionRead?.result;
        if (!options || selectionIssue(options, state.selection, card.effort ?? null)) return;
        const previous = state.attempted?.selection;
        if (!previous || !sameSelection(previous, state.selection))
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
                delete state.optionRead;
            }
        }
        return staleDraft;
    }

    function reset() {
        for (const [key, state] of states) {
            if (!state.attempted) states.delete(key);
            else {
                state.selection = state.attempted.selection;
                delete state.optionRead;
                state.edited = false;
            }
        }
    }

    function invalidateOptions(card: TodoCard) {
        const state = states.get(versionKey(card));
        if (state) delete state.optionRead;
    }

    return { view, submission, update, reset, invalidateOptions };
}

export type TodoRunSettings = ReturnType<ReturnType<typeof createTodoRunSettings>["view"]>;
