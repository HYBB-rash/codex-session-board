import { cloudIssue } from "../../i18n/wire/cloud.js";
import { object } from "../../object.js";
import { type CloudActivity, isLoadedCloudActivity } from "../cloud-activity.js";
import { isCloudProjectId } from "../cloud-directory.js";
import type { DraftModel } from "./cloud-draft-model.js";
import type { LoadedConversationAtoms } from "./cloud-loaded-activity.js";
import { activeRequest } from "./cloud-stream.js";
import {
    boardNewConversation,
    cloudDraftConversation,
    cloudDraftProject,
    isCloudDraftId,
    isLocalCloudDraftId,
} from "./conversation-route.js";
import { isThreadId, isUuid, type ThreadId } from "./identity.js";
import type { DesktopScope } from "./world.js";

export const cloudGeneration = "data-codex-enhancer-cloud-generation";
export const cloudPage = "data-codex-enhancer-cloud-page";
const cloudSubmittedConversation = "data-codex-enhancer-cloud-submitted-conversation";
const stopCloudDraftWatch = "codex-enhancer:cloud-draft-watch-stop";

export type CloudDraftTarget = { mode: "work"; projectId: string | null };

export type CloudDraftRequest = CloudDraftTarget & {
    action: "new";
    pageId: string;
    generation: string;
    boardRoute?: string;
};

export type SubmittedCloudDraft = CloudDraftTarget & { draftId: string };
type CloudDraftSubmission = SubmittedCloudDraft & { id: ThreadId; generation: string };

export function parseCloudDraftTarget(mode: unknown, projectId: unknown): CloudDraftTarget {
    if (mode === "work" && (projectId === null || isCloudProjectId(projectId)))
        return { mode, projectId };
    throw new Error(cloudIssue.draftDestination);
}

export function parseCloudDraft(input: Record<string, unknown>): CloudDraftRequest {
    const { mode, projectId, pageId, generation, boardRoute } = input;
    if (
        !isThreadId(pageId) ||
        !isThreadId(generation) ||
        (boardRoute !== undefined && !isThreadId(boardRoute))
    )
        throw new Error(cloudIssue.draftExpired);
    return {
        action: "new",
        ...parseCloudDraftTarget(mode, projectId),
        pageId,
        generation,
        ...(boardRoute && { boardRoute }),
    };
}

export function requireCloudPage(pageId: string, generation: string): Element {
    const panel = document.querySelector(`[${cloudPage}="${pageId}"]`);
    if (panel?.getAttribute(cloudGeneration) !== generation)
        throw new Error(cloudIssue.draftUnavailable);
    return panel;
}

export const nativeNewConversationMarkers = [
    "startNewConversation:",
    "prefillComposerMode",
    "freshDraft",
    "default_new_chats_to_work",
];

type NativeCloudComposer = (
    scope: DesktopScope,
    options: DraftModel & {
        activeProject: null;
        codexAppMode: CloudDraftTarget["mode"];
        freshDraft: true;
        chatGptProjectId: string | null;
        onFreshChatDraftCreated(id: unknown): void;
    },
) => unknown;

type CloudAssignment = Pick<CloudDraftSubmission, "id" | "mode">;

function hasSelectedMessage(mapping: unknown, node: string) {
    const selected = object<"id" | "message">(object(mapping)?.[node]);
    return selected?.id === node && object<"id">(selected.message)?.id === node;
}

export function assignedCloudDraft(
    reader: Pick<DesktopScope, "get">,
    { jS, fl, uh, zn, Od, Jv }: LoadedConversationAtoms,
    draftId: string,
    projectId: string | null,
): CloudAssignment | undefined {
    if (!isLocalCloudDraftId(draftId) || !jS || !fl || !uh || !zn || !Od || !Jv) return;
    const id = reader.get(jS, draftId);
    if (!isThreadId(id) || reader.get(jS, id) !== id) return;
    const origin = reader.get(uh, id);
    const node = reader.get(Od, id);
    if (origin !== "tpp" || !isThreadId(node)) return;
    for (const key of [id, draftId]) {
        if (
            reader.get(fl, key) !== true ||
            reader.get(uh, key) !== origin ||
            reader.get(zn, key) !== projectId ||
            reader.get(Od, key) !== node
        )
            return;
        if (!hasSelectedMessage(reader.get(Jv, key), node)) return;
    }
    return { id, mode: "work" };
}

export type NativeSubmission = CloudDraftTarget & { id: ThreadId; turnId: string };

export function activeCloudDraft(
    reader: Pick<DesktopScope, "get">,
    atoms: LoadedConversationAtoms,
    id: ThreadId,
    draftId: string,
    activity: CloudActivity | null,
): NativeSubmission | undefined {
    const turnId = activity?.turnId;
    if (
        !isUuid(turnId) ||
        !isLoadedCloudActivity(activity, { turnId, terminal: false }) ||
        activity.handoff
    )
        return;
    const get = (name: keyof LoadedConversationAtoms) => {
        const atom = atoms[name];
        return atom && reader.get(atom, id);
    };
    const projectId = get("zn");
    if (projectId !== null && !isCloudProjectId(projectId)) return;
    const request = activeRequest(get, turnId);
    if (!request || !isUuid(request.attempt)) return;
    const draft = assignedCloudDraft(reader, atoms, draftId, projectId);
    if (draft?.id !== id) return;
    return { ...draft, projectId, turnId };
}

type WatchCloudDraft = (
    id: string,
    settled: (assignment: CloudAssignment | null) => void,
) => (() => void) | undefined;

function publishCloudSubmission(
    panel: Element,
    { generation, projectId }: CloudDraftRequest,
    id: string,
    watch: WatchCloudDraft,
) {
    const lifetime = new AbortController();
    let detach: (() => void) | undefined;
    const stop = () => {
        lifetime.abort();
        const release = detach;
        detach = undefined;
        release?.();
    };
    panel.addEventListener(stopCloudDraftWatch, stop, { signal: lifetime.signal });
    detach = watch(id, (assignment) => {
        if (
            assignment &&
            !lifetime.signal.aborted &&
            panel.isConnected &&
            panel.getAttribute(cloudGeneration) === generation
        )
            panel.setAttribute(
                cloudSubmittedConversation,
                JSON.stringify({ generation, ...assignment, draftId: id, projectId }),
            );
        queueMicrotask(stop);
    });
    if (!detach) stop();
}

export function observeCloudSubmissions(
    panel: Element,
    accept: (submission: CloudDraftSubmission) => void,
) {
    const observer = new MutationObserver(() => {
        const publication = panel.getAttribute(cloudSubmittedConversation);
        if (!publication) return;
        panel.removeAttribute(cloudSubmittedConversation);
        const submission = readCloudSubmission(publication);
        if (submission) accept(submission);
    });
    observer.observe(panel, { attributes: true, attributeFilter: [cloudSubmittedConversation] });
    return () => {
        observer.disconnect();
        panel.dispatchEvent(new Event(stopCloudDraftWatch));
    };
}

function readCloudSubmission(publication: string): CloudDraftSubmission | undefined {
    try {
        const raw = object<"generation" | "id" | "draftId" | "mode" | "projectId">(
            JSON.parse(publication),
        );
        if (isThreadId(raw?.generation) && isThreadId(raw?.id) && isLocalCloudDraftId(raw.draftId))
            return {
                generation: raw.generation,
                id: raw.id,
                draftId: raw.draftId,
                ...parseCloudDraftTarget(raw.mode, raw.projectId),
            };
    } catch {}
    return undefined;
}

export async function openCloudComposer(
    draft: CloudDraftRequest,
    scope: DesktopScope,
    resolve: (markers: string[]) => Record<string, unknown>,
    current: () => void,
    navigate: (route: string | undefined, start: () => unknown) => Promise<unknown>,
    watch: WatchCloudDraft,
    selectModel: () => Promise<DraftModel>,
) {
    const { startNewConversation: start } = resolve(nativeNewConversationMarkers);
    if (typeof start !== "function") throw new Error(cloudIssue.composerMissing);
    current();
    const panel = requireCloudPage(draft.pageId, draft.generation);
    const popup = panel.querySelector(`[${boardNewConversation}]`);
    if (!popup) throw new Error(cloudIssue.draftClosed);
    const selection = await selectModel();
    current();
    if (
        requireCloudPage(draft.pageId, draft.generation) !== panel ||
        panel.querySelector(`[${boardNewConversation}]`) !== popup
    )
        throw new Error(cloudIssue.draftClosed);
    panel.dispatchEvent(new Event(stopCloudDraftWatch));
    return navigate(draft.boardRoute, () =>
        (start as NativeCloudComposer)(scope, {
            ...selection,
            activeProject: null,
            codexAppMode: draft.mode,
            freshDraft: true,
            chatGptProjectId: draft.projectId,
            onFreshChatDraftCreated(id) {
                if (!isCloudDraftId(id)) return;
                popup.setAttribute(cloudDraftConversation, id);
                if (draft.projectId) popup.setAttribute(cloudDraftProject, draft.projectId);
                if (!isThreadId(id)) publishCloudSubmission(panel, draft, id, watch);
            },
        }),
    );
}
