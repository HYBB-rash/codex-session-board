import { isUuid } from "../desktop/identity.js";
import type { TodoStore, TodoStoreTarget } from "./store.js";
import {
    savedSelection,
    type TodoRecord,
    type TodoRunRequest,
    type TodoRunVersion,
    type TodoSelection,
    todoEditable,
    todoEffort,
} from "./types.js";

const stale = "TODO 已在另一端更新，请检查最新设置后再运行";
const selectedValue = (value: unknown) =>
    value === null || (typeof value === "string" && value.length > 0 && value.length <= 512);

export function checkRunVersion(request: TodoRunVersion, current: TodoStoreTarget) {
    if (
        request.accountScope !== current.scope ||
        request.hostId !== current.connection.hostId ||
        request.storeId !== current.id ||
        !isUuid(request.id) ||
        !Number.isSafeInteger(request.sequence) ||
        request.sequence < 1 ||
        !Number.isSafeInteger(request.revision) ||
        request.revision < 1
    )
        throw new Error(stale);
}

const sameSelection = (left: TodoSelection, right: TodoSelection) =>
    left.model === right.model && left.serviceTier === right.serviceTier;

export async function runBasis(
    store: TodoStore,
    current: TodoStoreTarget,
    request: TodoRunRequest,
) {
    checkRunVersion(request, current);
    const { operation, revision, sequence, selection } = request;
    const prefix = `${sequence}.`;
    const bound =
        typeof operation === "string" &&
        operation.startsWith(prefix) &&
        isUuid(operation.slice(prefix.length));
    if (
        !(bound || isUuid(operation)) ||
        !selectedValue(selection?.model) ||
        !selectedValue(selection?.serviceTier)
    )
        throw new Error("TODO 运行请求无效，请刷新后重试");
    const latest = await store.latest(current, request.id);
    if (!latest || latest.sequence < sequence) throw new Error(stale);
    if (latest.sequence === sequence) {
        if (!bound || latest.revision !== revision || !todoEditable(latest.phase.kind))
            throw new Error(stale);
        return { ready: latest };
    }
    const winner =
        latest.sequence === sequence + 1
            ? latest
            : await store.version(current, request.id, sequence + 1);
    return { status: previousRunStatus(request, winner, latest) };
}

function previousRunStatus(request: TodoRunRequest, winner: TodoRecord, latest: TodoRecord) {
    const { operation, selection, revision } = request;
    const attempt = winner.lastRun;
    if (winner.phase.kind !== "preparing" || !attempt || attempt.revision !== revision)
        throw new Error(stale);
    if (attempt.operation !== operation) {
        if (latest.phase.kind === "complete" && !latest.phase.deleted) return "started";
        if (todoEditable(latest.phase.kind) || latest.phase.kind === "complete")
            throw new Error(stale);
        return "starting";
    }
    if (!sameSelection(attempt.selection, selection)) throw new Error(stale);
    return latest.lastRun?.operation === operation ? latest.phase.kind : "submitted";
}

export function submittedRecord(record: TodoRecord, request: TodoRunRequest): TodoRecord {
    const { input, revision } = record;
    const { operation, selection } = request;
    const normalized = { model: selection.model, serviceTier: selection.serviceTier };
    return {
        ...record,
        input: {
            ...input,
            settings: {
                ...input.settings,
                ...normalized,
                explicitEffort: Boolean(todoEffort(input.settings)),
            },
        },
        lastRun: { operation, selection: normalized, revision },
        revision: revision + Number(!sameSelection(savedSelection(input.settings), selection)),
        updatedAt: Date.now() / 1000,
    };
}
