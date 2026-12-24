import { randomUUID } from "node:crypto";
import {
    type CloudActivity,
    type CloudRecordEvidence,
    expiredCloudEvidenceMessage,
} from "../../../extensions/cloud-activity.js";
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
import { cloudIssue } from "../../../i18n/wire/cloud.js";
import { object, sameJsonValue } from "../../../object.js";

type Evidence = {
    token: CloudRecordEvidence;
    visit: Visit;
    activity: CloudActivity | null;
    running?: boolean;
    origin?: CloudConversation["origin"];
};
type ThreadRead = {
    sequence: number;
    inactive?: true;
    interruption?: CloudInterruption;
    evidence?: Evidence;
};
type Workspace = Map<ThreadId, ThreadRead>;
type Visit = { workspace: Workspace; since: number; directorySequence: number };
type DocumentAccess = { scope: string; visit?: Visit };

function matchesObservation(previous: Evidence, row: CloudConversation) {
    return (
        (previous.origin === undefined || previous.origin === row.origin) &&
        (previous.running === undefined || previous.running === cloudConversationRunning(row)) &&
        sameJsonValue(previous.activity, row.activity ?? null)
    );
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

function editableActivity(thread: ThreadRead, row: CloudConversation) {
    return thread.interruption ? null : (row.activity ?? null);
}

function acceptsDetail(thread: ThreadRead, row: CloudConversation) {
    if (row.archived || !writableCloudOrigin(row.origin)) {
        thread.inactive = true;
        return false;
    }
    delete thread.inactive;
    hasSettledExecution(thread, row.activity);
    return true;
}

export function createCloudRecordEvidence() {
    const workspaces = new Map<string, Workspace>();
    const documents = new WeakMap<object, DocumentAccess>();
    const retiredAt = new Map<string, number>();
    let sequence = 0;

    function access(scope: string, document: object) {
        const previous = documents.get(document);
        if (previous?.scope === scope) return previous;
        const next: DocumentAccess = { scope };
        documents.set(document, next);
        return next;
    }

    function checkAccount(document: object, requested?: string) {
        const started =
            documents.get(document) ?? (requested ? access(requested, document) : undefined);
        const issued = sequence;
        return (scope?: string) => {
            if (documents.get(document) !== started) return false;
            if (requested && (retiredAt.get(requested) ?? 0) > issued) return false;
            if (scope) access(scope, document);
            else documents.delete(document);
            return true;
        };
    }

    function visit(scope: string, document: object) {
        const workspace = workspaces.get(scope) ?? new Map<ThreadId, ThreadRead>();
        workspaces.set(scope, workspace);
        const active = access(scope, document);
        if (active.visit?.workspace !== workspace)
            active.visit = { workspace, since: Date.now() / 1000, directorySequence: 0 };
        return active.visit;
    }

    function currentVisit(scope: string, document: object, owner: Visit) {
        return (
            documents.get(document)?.visit === owner && workspaces.get(scope) === owner.workspace
        );
    }

    function begin(
        scope: string,
        id: ThreadId,
        document: object,
        started = ++sequence,
        limit = 128,
    ) {
        const owner = visit(scope, document);
        const { workspace } = owner;
        const thread = workspace.get(id) ?? { sequence: 0 };
        workspace.delete(id);
        workspace.set(id, thread);
        if (workspace.size > limit) {
            const oldest = workspace.keys().next();
            if (!oldest.done) workspace.delete(oldest.value);
        }
        const current = () =>
            currentVisit(scope, document, owner) &&
            owner.directorySequence <= started &&
            workspace.get(id) === thread &&
            thread.sequence <= started;

        function grant(
            activity: CloudActivity | null,
            origin?: CloudConversation["origin"],
            running?: boolean,
        ) {
            const token = { id: randomUUID(), since: owner.since, at: Date.now() / 1000 };
            thread.sequence = started;
            thread.evidence = {
                token,
                visit: owner,
                activity,
                ...(running !== undefined && { running }),
                ...(origin !== undefined && { origin }),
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
                const activity = editableActivity(thread, row);
                if (issue)
                    return {
                        ...row,
                        recordEvidence: grant(activity, row.origin, cloudConversationRunning(row)),
                    };
                if (
                    thread.evidence?.running === undefined ||
                    !matchesObservation(thread.evidence, row)
                )
                    delete thread.evidence;
                return row;
            },
            loaded(activity: CloudActivity | null, origin?: CloudConversation["origin"]) {
                if (
                    !activity?.phase ||
                    !current() ||
                    thread.inactive ||
                    !hasSettledExecution(thread, activity)
                )
                    return activity;
                return { ...activity, recordEvidence: grant(activity, origin) };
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
            throw new Error(expiredCloudEvidenceMessage);
        const { record } = update;
        const origin = object<"cloudOrigin">(record)?.cloudOrigin;
        if (origin !== undefined && evidence.origin !== undefined && origin !== evidence.origin)
            throw new Error(cloudIssue.nativeOrigin);
        const result = save({ ...update, lifecycle: verifiedLifecycle(input, evidence) });
        delete thread.evidence;
        return result;
    }

    function beginDirectory(scope: string, document: object) {
        const owner = visit(scope, document);
        const started = ++sequence;
        function assertCurrent() {
            if (!currentVisit(scope, document, owner)) throw new Error(cloudIssue.workspaceChanged);
            if (owner.directorySequence > started) throw new Error(cloudIssue.directoryChanged);
        }
        return {
            assertCurrent,
            inspect(rows: CloudConversation[]) {
                assertCurrent();
                owner.directorySequence = started;
                return inspectDirectory(scope, document, owner, rows);
            },
        };
    }

    function inspectDirectory(
        scope: string,
        document: object,
        owner: Visit,
        rows: CloudConversation[],
    ) {
        const started = owner.directorySequence;
        const byId = new Map(rows.map((row) => [row.id, row]));
        retireMissing(owner, byId, started);
        const limit = 128 + rows.length;
        return rows.map((row) => {
            if (!row.activity?.phase || row.archived || !writableCloudOrigin(row.origin))
                return row;
            if (owner.workspace.get(row.id)?.evidence?.running !== undefined) return row;
            const observed = begin(scope, row.id, document, started, limit).loaded(
                row.activity,
                row.origin,
            );
            if (!observed?.recordEvidence) return row;
            return { ...row, recordEvidence: observed.recordEvidence };
        });
    }

    return {
        checkAccount,
        currentVisit,
        visit,
        begin,
        beginDirectory,
        commit,
        invalidate(scope: string, id: ThreadId) {
            const workspace = workspaces.get(scope);
            const thread = workspace?.get(id);
            if (!thread) return;
            const { evidence: _retired, ...known } = thread;
            workspace?.set(id, known);
        },
        retire(scope: string) {
            retiredAt.set(scope, ++sequence);
            workspaces.delete(scope);
        },
    };
}

function verifiedLifecycle(input: unknown, { activity, running, token }: Evidence) {
    if (input === undefined && running !== undefined) return undefined;
    const request = object<"kind" | "intent" | "reason" | "state">(input);
    if (request?.kind === "observe" && activity?.phase)
        return { kind: "observe", activity, since: token.since };
    if (request?.kind === "edit-defer-reason" && running !== undefined)
        return { kind: request.kind, reason: request.reason };
    if (request?.kind === "place" && running !== undefined)
        return { kind: "place", state: request.state, reason: request.reason, at: token.at };
    if (request?.kind === "intent" && activity?.phase && running !== undefined)
        return {
            kind: "intent",
            intent: request.intent,
            reason: request.reason,
            activity,
            running,
            at: token.at,
        };
    throw new Error(cloudIssue.evidenceUnavailable);
}

function retireMissing(owner: Visit, byId: Map<ThreadId, CloudConversation>, started: number) {
    for (const [id, thread] of owner.workspace) {
        if (thread.sequence > started || thread.evidence?.visit !== owner) continue;
        const row = byId.get(id);
        if (
            !row ||
            row.archived ||
            !writableCloudOrigin(row.origin) ||
            !matchesObservation(thread.evidence, row)
        )
            delete thread.evidence;
    }
    for (const [id, thread] of owner.workspace)
        if (!byId.has(id) && !thread.evidence && !thread.interruption && thread.sequence <= started)
            owner.workspace.delete(id);
}
