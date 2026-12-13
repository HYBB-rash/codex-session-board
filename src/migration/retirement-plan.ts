import { object } from "../object.js";
import type { Archive } from "./retirement-archive.js";
import { reconcile } from "./retirement-evidence.js";
import { hash } from "./retirement-files.js";
import type { SavedPriority } from "./retirement-index.js";

type Decision = ReturnType<typeof reconcile>["decisions"][number];
export interface PriorityChange {
    decision: Decision;
    previous: SavedPriority | null;
    legacy: SavedPriority | null;
    action: "archive" | "pending" | "conflict" | "keep" | "equal" | "copy";
    operation: string;
}

function operationId(parts: unknown[]) {
    const digest = hash(JSON.stringify(parts));
    return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

function decide(
    decision: Decision,
    legacy: SavedPriority | null,
    previous: SavedPriority | null,
    choices: unknown[],
): PriorityChange["action"] {
    if (decision.outcome === "archived") return "archive";
    if (decision.outcome !== "confirmed") return decision.outcome;
    if (!legacy) return "keep";
    if (!previous) return "copy";
    if (legacy.value === previous.value) return "equal";
    const matches = choices.filter((item) => object<"thread">(item)?.thread === decision.thread);
    const choice = object<"legacy" | "target" | "take">(matches[0]);
    if (
        matches.length !== 1 ||
        choice?.legacy !== legacy.sha256 ||
        choice.target !== previous.sha256
    )
        return "conflict";
    if (choice.take === "session") return "keep";
    return choice.take === "retired" ? "copy" : "conflict";
}

export function priorityPlan(archive: Archive, raw: unknown) {
    const { account, decisions, epoch, evidence, resolutions } = reconcile(archive, raw);
    const { scope, stores } = account;
    if (account.problems.length || archive.index.board.problems.length)
        throw new Error("请先核对损坏的记录或缺失的附件");
    const priorities = new Map(account.priorities.map((row) => [row.key, row]));
    const ids = new Set(decisions.map((row) => row.source.id));
    for (const key of priorities.keys())
        if (key.startsWith("todo.") && !ids.has(key.slice(5)))
            throw new Error("旧优先级缺少可核实的来源，不能启用该范围");
    const changes = decisions.map((decision): PriorityChange => {
        const legacy = priorities.get(`todo.${decision.source.id}`) ?? null;
        const previous = priorities.get(`session.${decision.thread}`) ?? null;
        const action = decide(decision, legacy, previous, resolutions);
        const operation = operationId([
            scope,
            stores,
            decision.source.sha256,
            legacy?.sha256,
            decision.thread,
            previous?.sha256,
            action,
        ]);
        return { decision, legacy, previous, action, operation };
    });
    const plan = {
        schema: 1,
        scope,
        stores,
        epoch,
        digest: archive.digest,
        hostId: archive.plan.hostId,
        evidence,
        changes,
    };
    return { ...plan, token: hash(JSON.stringify(plan)) };
}

export type PriorityPlan = ReturnType<typeof priorityPlan>;
