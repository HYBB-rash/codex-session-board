import type { CloudConversation } from "../../extensions/cloud-directory.js";
import { isCloudRateLimited } from "../../extensions/cloud-rate-limit.js";
import type { ThreadId } from "../../extensions/desktop/identity.js";
import { cloudIssue } from "../../i18n/wire/cloud.js";
import { cloudReadPauseError, createCloudReadCooldown } from "./cloud-read-cooldown.js";

type ObservedRead = { sender: object; pending: Promise<CloudConversation> };
type WorkspaceRead = {
    cooldown: ReturnType<typeof createCloudReadCooldown>;
    revision: number;
    observedDetails: Map<ThreadId, ObservedRead>;
};

export function createCloudCatalogRefresh(clock = Date.now) {
    const workspaces = new Map<string, WorkspaceRead>();
    function workspace(scope: string, assertWorkspace: () => void) {
        const state: WorkspaceRead = workspaces.get(scope) ?? {
            cooldown: createCloudReadCooldown(clock),
            revision: 0,
            observedDetails: new Map(),
        };
        workspaces.set(scope, state);
        const current = () => {
            if (workspaces.get(scope) !== state) throw new Error(cloudIssue.workspaceChanges);
            assertWorkspace();
        };
        current();
        return { state, current };
    }

    function revisionGuard(state: WorkspaceRead, current: () => void) {
        const revision = state.revision;
        return () => {
            current();
            if (state.revision !== revision) throw new Error(cloudIssue.directoryChanged);
        };
    }

    function readFailure(state: WorkspaceRead, error: unknown, current: () => void) {
        current();
        if (!isCloudRateLimited(error)) return error;
        state.cooldown.pauseAfter(error);
        return cloudReadPauseError(state.cooldown.until());
    }

    async function readDetail<T>(
        state: WorkspaceRead,
        readApp: () => Promise<T>,
        current: () => void,
    ) {
        if (state.cooldown.paused()) throw cloudReadPauseError(state.cooldown.until());
        try {
            const result = await readApp();
            current();
            return result;
        } catch (error) {
            throw readFailure(state, error, current);
        }
    }

    async function observeDetail(
        scope: string,
        id: ThreadId,
        sender: object,
        readApp: () => Promise<CloudConversation>,
        assertWorkspace: () => void,
        verifyWindow: () => Promise<unknown>,
    ) {
        const { state, current } = workspace(scope, assertWorkspace);
        const assertRevision = revisionGuard(state, current);
        for (
            let existing = state.observedDetails.get(id);
            existing && existing.sender !== sender;
            existing = state.observedDetails.get(id)
        ) {
            const row = await joinEarlyRead(existing.pending, current);
            assertRevision();
            if (row === undefined) continue;
            await verifyWindow();
            assertRevision();
            return row;
        }
        const read = readDetail(state, readApp, assertRevision).finally(() => {
            if (state.observedDetails.get(id)?.pending === read) state.observedDetails.delete(id);
        });
        state.observedDetails.set(id, { sender, pending: read });
        return read;
    }

    async function joinEarlyRead<T>(
        pending: Promise<T>,
        current: () => void,
        valid?: () => boolean,
    ) {
        try {
            const value = await pending;
            return valid?.() === false ? undefined : value;
        } catch (error) {
            current();
            if (isCloudRateLimited(error)) throw error;
            return undefined;
        }
    }

    return {
        detail<T>(scope: string, readApp: () => Promise<T>, assertWorkspace: () => void) {
            const { state, current } = workspace(scope, assertWorkspace);
            return readDetail(state, readApp, current);
        },
        observeDetail,
        invalidate(scope: string) {
            const state = workspaces.get(scope);
            if (!state) return;
            state.revision++;
            state.observedDetails.clear();
        },
        retire: (scope: string) => workspaces.delete(scope),
    };
}
