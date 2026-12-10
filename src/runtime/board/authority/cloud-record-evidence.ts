import { randomUUID } from "node:crypto";
import type { CloudActivity, CloudRecordEvidence } from "../../../extensions/cloud-activity.js";
import type { CloudConversation } from "../../../extensions/cloud-directory.js";
import {
    cloudConversationRunning,
    writableCloudOrigin,
} from "../../../extensions/desktop/cloud-mutation.js";
import { nativeRequestTimeoutMs } from "../../../extensions/desktop/connection.js";
import type { ThreadId } from "../../../extensions/desktop/identity.js";
import { object, sameJsonValue } from "../../../object.js";

type Evidence = {
    token: CloudRecordEvidence;
    visit: Visit;
    activity: CloudActivity | null;
    running?: boolean;
};
type ThreadRead = { sequence: number; inactive?: true; evidence?: Evidence };
type Workspace = Map<ThreadId, ThreadRead>;
type Visit = { workspace: Workspace; since: number };

function matchesDetail(
    previous: Evidence | undefined,
    activity: CloudActivity | null,
    running: boolean,
) {
    return previous?.running === running && sameJsonValue(previous.activity, activity);
}

export function createCloudRecordEvidence() {
    const workspaces = new Map<string, Workspace>();
    const documents = new WeakMap<object, Visit>();
    let sequence = 0;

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
                if (row.archived || !writableCloudOrigin(row.origin)) {
                    thread.inactive = true;
                    delete thread.evidence;
                    return row;
                }
                delete thread.inactive;
                const activity = row.activity ?? null;
                const running = cloudConversationRunning(row);
                if (issue) return { ...row, recordEvidence: grant(activity, running) };
                if (!matchesDetail(thread.evidence, activity, running)) delete thread.evidence;
                return row;
            },
            loaded(activity: CloudActivity | null) {
                if (!activity?.phase || !current() || thread.inactive) return activity;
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

    return {
        visit,
        begin,
        commit,
        invalidate: (scope: string, id: ThreadId) => workspaces.get(scope)?.delete(id),
        retire: (scope: string) => workspaces.delete(scope),
    };
}

function verifiedLifecycle(input: unknown, { activity, running, token }: Evidence) {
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
