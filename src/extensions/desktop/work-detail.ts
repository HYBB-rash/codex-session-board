import { assistanceError } from "../../i18n/assistance.js";
import { object } from "../../object.js";
import { cloudReviewText, cloudTime, recentCloudMessages } from "../cloud-activity.js";
import { cloudProjectKey, isCloudProjectId, sameCloudTime } from "../cloud-directory.js";
import { isCloudRateLimited } from "../cloud-rate-limit.js";
import { plainAnswer } from "../preview.js";
import { loadedQueries } from "./cloud-client-data.js";
import type { CloudArchiveSelection } from "./cloud-mutation.js";
import type { watchClientCache } from "./cloud-passive.js";
import { encodeCloudCardId, isThreadId, type ThreadId } from "./identity.js";

export interface WorkSession {
    id: string;
    source?: string;
    cloudSource?: string;
    threadId?: string;
    accountScope?: string;
    accessId?: string;
    cloudManaged?: true;
    projectId?: string | null;
    state: string | null;
    cloudArchiveTurn?: CloudArchiveSelection;
    archived?: boolean;
    readOnly?: boolean;
    canOpen?: boolean;
    updatedAt: number;
}

type Listener = NonNullable<ReturnType<typeof watchClientCache>>;

export interface WorkAccess {
    generation: string;
    accountScope: string;
    accountId: string;
    listener: Listener;
    fetch(id: ThreadId): Promise<unknown>;
    current(): void;
}

function thread(access: WorkAccess, session: WorkSession) {
    const { id, threadId } = session;
    if (
        session.cloudManaged === true &&
        session.source === "cloud" &&
        session.cloudSource === "work" &&
        session.canOpen === true &&
        session.archived === false &&
        session.readOnly === false &&
        session.accountScope === access.accountScope &&
        isThreadId(threadId) &&
        id === encodeCloudCardId(access.accountScope, threadId) &&
        session.accessId === JSON.stringify([access.generation, id, "tpp"])
    )
        return threadId;
    return undefined;
}

function cachedDetails(listener: Listener) {
    const cache = { getQueryCache: () => ({ getAll: listener.queries }) };
    const details = new Map<ThreadId, unknown>();
    for (const { queryKey, data } of loadedQueries(cache)) {
        const [key, id] = queryKey;
        if (key === "chatgpt-conversation" && queryKey.length === 2 && isThreadId(id))
            details.set(id, details.has(id) ? null : data);
    }
    return details;
}

function branch(access: WorkAccess, session: WorkSession, id: ThreadId, data: unknown) {
    const raw = object<
        | "conversation_id"
        | "conversation_origin"
        | "workspace_id"
        | "is_archived"
        | "is_temporary_chat"
        | "gizmo_id"
        | "update_time"
        | "is_read_only"
    >(data);
    const project = raw?.gizmo_id ?? null;
    if (
        raw?.conversation_id !== id ||
        raw.conversation_origin !== "tpp" ||
        raw.is_archived !== false ||
        raw.is_temporary_chat ||
        raw.is_read_only ||
        (raw.workspace_id != null && raw.workspace_id !== access.accountId) ||
        (project !== null && !isCloudProjectId(project)) ||
        (project ? cloudProjectKey(project) : null) !== session.projectId ||
        !session.updatedAt ||
        !sameCloudTime(session.updatedAt, cloudTime(raw.update_time))
    )
        return;
    const { branches } = access.listener;
    return branches ? branches.selectedBranch(id, project, raw) : raw;
}

export function workReviews(access: WorkAccess, sessions: WorkSession[]) {
    access.current();
    const details = cachedDetails(access.listener);
    const excerpts = new Map<string, string>();
    for (const session of sessions) {
        const turn = session.cloudArchiveTurn;
        if (
            session.state !== "review" ||
            !turn ||
            !("messageId" in turn) ||
            turn.state !== "review"
        )
            continue;
        const id = thread(access, session);
        if (!id || !details.has(id)) continue;
        const text = cloudReviewText(branch(access, session, id, details.get(id)), turn.messageId);
        const excerpt = text && plainAnswer(text);
        if (excerpt) excerpts.set(session.id, excerpt);
    }
    return excerpts;
}

interface Reads {
    pending: Map<ThreadId, Promise<unknown>>;
    paused: number;
}
const reads = new WeakMap<Listener, Reads>();

function fetchOnce(access: WorkAccess, id: ThreadId) {
    const queue: Reads = reads.get(access.listener) ?? { pending: new Map(), paused: 0 };
    reads.set(access.listener, queue);
    const existing = queue.pending.get(id);
    if (existing) return existing;
    if (queue.pending.size >= 2 || queue.paused > Date.now()) throw assistanceError("workBusy");
    const result = access
        .fetch(id)
        .catch((error: unknown) => {
            if (isCloudRateLimited(error)) queue.paused = Date.now() + 30000;
            throw assistanceError("workFailed");
        })
        .finally(() => queue.pending.delete(id));
    queue.pending.set(id, result);
    return result;
}

export async function readWorkMessages(access: WorkAccess, session: WorkSession) {
    access.current();
    const id = thread(access, session);
    if (!id) throw assistanceError("workChanged");
    const cached = branch(access, session, id, cachedDetails(access.listener).get(id));
    if (cached) return recentCloudMessages(cached);
    await fetchOnce(access, id);
    access.current();
    return recentCloudMessages(branch(access, session, id, cachedDetails(access.listener).get(id)));
}
