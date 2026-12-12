import { randomUUID } from "node:crypto";
import type { CloudActivity, CloudRecordEvidence } from "../../../extensions/cloud-activity.js";
import type { CloudConversation } from "../../../extensions/cloud-directory.js";
import {
    cloudConversationRunning,
    writableCloudOrigin,
} from "../../../extensions/desktop/cloud-mutation.js";
import { nativeRequestTimeoutMs } from "../../../extensions/desktop/connection.js";
import type { ThreadId } from "../../../extensions/desktop/identity.js";
import {
    type CloudInterruption,
    resolvesCloudInterruption,
} from "../../../extensions/lifecycle.js";
import { object, sameJsonValue } from "../../../object.js";

type Evidence = {
    token: CloudRecordEvidence;
    visit: Visit;
    activity: CloudActivity | null;
    running?: boolean;
};
type ThreadRead = {
    sequence: number;
    inactive?: true;
    interruption?: CloudInterruption;
    evidence?: Evidence;
};
type Workspace = Map<ThreadId, ThreadRead>;
type Visit = { workspace: Workspace; since: number };

function matchesDetail(
    previous: Evidence | undefined,
    activity: CloudActivity | null,
    running: boolean,
) {
    return previous?.running === running && sameJsonValue(previous.activity, activity);
}

function hasSettledExecution(thread: ThreadRead, activity?: CloudActivity | null) {
    if (!activity) return !thread.interruption;
    const at = activity.unattributedInterruptionAt;
    if (at !== undefined && activity.turnId !== null) {
        const prior = thread.interruption;
        if (!prior || prior.at === null || (at !== null && at >= prior.at))
            thread.interruption = { turnId: activity.turnId, at };
        return false;
    }
    if (!thread.interruption) return true;
    if (!resolvesCloudInterruption(thread.interruption, activity)) return false;
    delete thread.interruption;
    return true;
}

function acceptsDetail(thread: ThreadRead, row: CloudConversation) {
    if (row.archived || !writableCloudOrigin(row.origin)) {
        thread.inactive = true;
        return false;
    }
    delete thread.inactive;
    return hasSettledExecution(thread, row.activity) && Boolean(row.activity?.phase);
}

export function createCloudRecordEvidence() {
    const workspaces = new Map<string, Workspace>();
    const documents = new WeakMap<object, Visit>();
    let sequence = 0;

    function checkAccount(document: object) {
        const started = documents.get(document);
        return (scope?: string) => {
            const active = documents.get(document);
            const matches = active && scope && active.workspace === workspaces.get(scope);
            if (active !== started) return !started && Boolean(matches);
            if (active && !matches) documents.delete(document);
            return true;
        };
    }

    function visit(scope: string, document: object) {
        const workspace = workspaces.get(scope) ?? new Map<ThreadId, ThreadRead>();
        workspaces.set(scope, workspace);
        const previous = documents.get(document);
        if (previous?.workspace === workspace) return previous;
        const next = { workspace, since: Date.now() / 1000 };
        documents.set(document, next);
        return next;
    }

    function begin(scope: string, id: ThreadId, document: object) {
        const owner = visit(scope, document);
        const { workspace } = owner;
        const thread = workspace.get(id) ?? { sequence: 0 };
        workspace.delete(id);
        workspace.set(id, thread);
        if (workspace.size > 128) {
            const oldest = workspace.keys().next();
            if (!oldest.done) workspace.delete(oldest.value);
        }
        const started = ++sequence;
        const current = () =>
            documents.get(document) === owner &&
            workspaces.get(scope) === workspace &&
            workspace.get(id) === thread &&
            thread.sequence <= started;

        function grant(activity: CloudActivity | null, running?: boolean) {
            const token = { id: randomUUID(), since: owner.since, at: Date.now() / 1000 };
            thread.sequence = started;
            thread.evidence = {
                token,
                visit: owner,
                activity,
                ...(running !== undefined && { running }),
            };
            return token;
        }

        return {
            detail(row: CloudConversation, issue?: true) {
                if (row.id !== id || !current()) return row;
                thread.sequence = started;
                if (!acceptsDetail(thread, row)) {
                    delete thread.evidence;
                    return row;
                }
                const activity = row.activity ?? null;
                const running = cloudConversationRunning(row);
                if (issue) return { ...row, recordEvidence: grant(activity, running) };
                if (!matchesDetail(thread.evidence, activity, running)) delete thread.evidence;
                return row;
            },
            loaded(activity: CloudActivity | null) {
                if (
                    !activity?.phase ||
                    !current() ||
                    thread.inactive ||
                    !hasSettledExecution(thread, activity)
                )
                    return activity;
                return { ...activity, recordEvidence: grant(activity) };
            },
        };
    }

    function commit(
        scope: string,
        id: ThreadId,
        document: object,
        { evidence: token, lifecycle: input, ...update }: Record<string, unknown>,
        save: (update: unknown) => unknown,
    ) {
        const owner = visit(scope, document);
        const thread = owner.workspace.get(id);
        const evidence = thread?.evidence;
        if (
            !thread ||
            evidence?.visit !== owner ||
            typeof token !== "string" ||
            evidence.token.id !== token ||
            Date.now() - evidence.token.at * 1000 > nativeRequestTimeoutMs
        )
            throw new Error("云端会话缺少当前原生轮次证据，请重新核对");
        const result = save({ ...update, lifecycle: verifiedLifecycle(input, evidence) });
        delete thread.evidence;
        return result;
    }

    function inspectDirectory(
        scope: string,
        document: object | undefined,
        rows: CloudConversation[],
    ) {
        if (!document) return rows;
        const owner = visit(scope, document);
        const byId = new Map(rows.map((row) => [row.id, row]));
        for (const [id, thread] of owner.workspace) {
            if (thread.evidence?.visit !== owner) continue;
            const row = byId.get(id);
            if (
                !row ||
                row.archived ||
                !row.activity?.phase ||
                !sameJsonValue(thread.evidence.activity, row.activity)
            )
                delete thread.evidence;
        }
        let issued = 0;
        return rows.map((row) => {
            if (!row.activity?.phase || row.archived || !writableCloudOrigin(row.origin))
                return row;
            if (owner.workspace.get(row.id)?.evidence?.running !== undefined) return row;
            if (issued >= 96) return row;
            const observed = begin(scope, row.id, document).loaded(row.activity);
            if (!observed?.recordEvidence) return row;
            issued++;
            return { ...row, recordEvidence: observed.recordEvidence };
        });
    }

    return {
        checkAccount,
        visit,
        begin,
        inspectDirectory,
        commit,
        invalidate(scope: string, id: ThreadId) {
            const workspace = workspaces.get(scope);
            const thread = workspace?.get(id);
            if (!thread) return;
            const { evidence: _retired, ...known } = thread;
            workspace?.set(id, known);
        },
        retire: (scope: string) => workspaces.delete(scope),
    };
}

function verifiedLifecycle(input: unknown, { activity, running, token }: Evidence) {
    if (input === undefined && running !== undefined) return undefined;
    const request = object<"kind" | "intent" | "reason">(input);
    if (request?.kind === "observe" && activity)
        return { kind: "observe", activity, since: token.since };
    if (request?.kind === "intent" && running !== undefined)
        return {
            kind: "intent",
            intent: request.intent,
            reason: request.reason,
            activity,
            running,
            at: token.at,
        };
    throw new Error("此原生轮次证据无法用于当前操作");
}
