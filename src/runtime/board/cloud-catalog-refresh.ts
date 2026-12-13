import type {
    CloudConversation,
    CloudHistoryWindow,
    CloudProject,
} from "../../extensions/cloud-directory.js";
import { isCloudRateLimited } from "../../extensions/cloud-rate-limit.js";
import type { ThreadId } from "../../extensions/desktop/identity.js";
import { cloudReadPauseError, createCloudReadCooldown } from "./cloud-read-cooldown.js";

type Fresh<T> = { value: T; expiresAt: number };
type EarlyRead<T> = {
    pending?: { result: Promise<T>; startedAt: number };
    recent?: Fresh<T> & { startedAt: number };
};
type ObservedRead = { sender: object; pending: Promise<CloudConversation> };
type WorkspaceRead = {
    cooldown: ReturnType<typeof createCloudReadCooldown>;
    lastHealthyReadStartedAt: number;
    revision: number;
    activeHead: EarlyRead<CloudHistoryWindow>;
    activePages: Map<number, EarlyRead<CloudHistoryWindow>>;
    archivedPages: Map<number, EarlyRead<CloudHistoryWindow>>;
    observedDetails: Map<ThreadId, ObservedRead>;
    projects: EarlyRead<CloudProject[]>;
};

const cloudOlderHistoryIntervalMs = 12000;
const earlyReadReuseMs = 3000;
const observedHeadReuseMs = 7500;

export function createCloudCatalogRefresh(clock = Date.now) {
    const workspaces = new Map<string, WorkspaceRead>();
    const fresh = <T>(entry?: Fresh<T>) =>
        entry && clock() < entry.expiresAt ? entry.value : undefined;

    function recentEarlyRead<T>(
        entry: EarlyRead<T>["recent"],
        reuseSinceStart: number | undefined,
        notBefore: number,
    ) {
        if (!entry || entry.startedAt < notBefore) return;
        if (reuseSinceStart === undefined) return fresh(entry);
        return clock() - entry.startedAt < reuseSinceStart ? entry.value : undefined;
    }

    function workspace(scope: string, assertWorkspace: () => void) {
        const state: WorkspaceRead = workspaces.get(scope) ?? {
            cooldown: createCloudReadCooldown(clock),
            lastHealthyReadStartedAt: 0,
            revision: 0,
            activeHead: {},
            activePages: new Map<number, EarlyRead<CloudHistoryWindow>>(),
            archivedPages: new Map<number, EarlyRead<CloudHistoryWindow>>(),
            observedDetails: new Map(),
            projects: {},
        };
        workspaces.set(scope, state);
        const current = () => {
            if (workspaces.get(scope) !== state) throw new Error("云端工作区设置已变更");
            assertWorkspace();
        };
        current();
        return { state, current };
    }

    function revisionGuard(state: WorkspaceRead, current: () => void) {
        const revision = state.revision;
        return () => {
            current();
            if (state.revision !== revision) throw new Error("云端会话目录已变更");
        };
    }

    function recordHealthyRead(state: WorkspaceRead, startedAt: number) {
        state.lastHealthyReadStartedAt = Math.max(state.lastHealthyReadStartedAt, startedAt);
    }

    function startEarlyRead<T>(
        state: WorkspaceRead,
        read: EarlyRead<T>,
        readApp: (startedAt: number) => Promise<T>,
        current: () => void,
    ) {
        const revision = state.revision;
        const startedAt = clock();
        const pending = readApp(startedAt)
            .then((value) => {
                current();
                if (state.revision !== revision) throw new Error("云端会话目录已变更");
                recordHealthyRead(state, startedAt);
                read.recent = { value, startedAt, expiresAt: clock() + earlyReadReuseMs };
                return value;
            })
            .catch((error: unknown) => {
                throw readFailure(state, error, current);
            })
            .finally(() => {
                if (read.pending?.result === pending) delete read.pending;
            });
        read.pending = { result: pending, startedAt };
        return pending;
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
        const startedAt = clock();
        try {
            const result = await readApp();
            current();
            recordHealthyRead(state, startedAt);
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

    function historyReadForOffset(pages: WorkspaceRead["activePages"], offset: number) {
        for (const [key, page] of pages) {
            if (page.pending || fresh(page.recent)) continue;
            if (!recentEarlyRead(page.recent, cloudOlderHistoryIntervalMs, 0)) pages.delete(key);
        }
        const page = pages.get(offset) ?? {};
        pages.set(offset, page);
        return page;
    }

    function earlyReader<T>(select: (state: WorkspaceRead, offset: number) => EarlyRead<T>) {
        return async (
            scope: string,
            readApp: (startedAt: number) => Promise<T>,
            assertWorkspace: () => void,
            verifyWindow: () => Promise<unknown>,
            offset = 0,
            reuseSinceStart?: number,
        ) => {
            const { state, current } = workspace(scope, assertWorkspace);
            const read = select(state, offset);
            function assertRevision(revision: number) {
                current();
                if (state.revision !== revision) throw new Error("云端会话目录已变更");
            }
            async function shared(value: T, revision: number) {
                await verifyWindow();
                assertRevision(revision);
                return value;
            }
            const observedRevision = state.revision;
            const joined = read.pending;
            const existing =
                joined &&
                (await joinEarlyRead(
                    joined.result,
                    current,
                    () => joined.startedAt >= state.cooldown.until(),
                ));
            if (existing !== undefined) return shared(existing, observedRevision);
            if (state.cooldown.paused()) throw cloudReadPauseError(state.cooldown.until());
            const revision = state.revision;
            const recent = recentEarlyRead(read.recent, reuseSinceStart, state.cooldown.until());
            if (recent !== undefined) return shared(recent, revision);
            const pending = read.pending?.result;
            const value = await (pending ?? startEarlyRead(state, read, readApp, current));
            assertRevision(revision);
            return pending ? shared(value, revision) : value;
        };
    }

    const readActivePage = earlyReader((state, offset) =>
        historyReadForOffset(state.activePages, offset),
    );
    const readActiveHead = earlyReader((state) => state.activeHead);
    const readArchivedPage = earlyReader((state, offset) =>
        historyReadForOffset(state.archivedPages, offset),
    );
    return {
        detail<T>(scope: string, readApp: () => Promise<T>, assertWorkspace: () => void) {
            const { state, current } = workspace(scope, assertWorkspace);
            return readDetail(state, readApp, current);
        },
        observeDetail,
        async history(
            scope: string,
            readApp: () => Promise<CloudHistoryWindow>,
            assertWorkspace: () => void,
            verifyWindow: () => Promise<unknown>,
            { archived, offset, observe }: { archived: boolean; offset: number; observe?: true },
        ) {
            if (!archived && offset === 0) {
                const head = await readActiveHead(
                    scope,
                    async (readStartedAt) => ({ ...(await readApp()), readStartedAt }),
                    assertWorkspace,
                    verifyWindow,
                    offset,
                    observe ? observedHeadReuseMs : undefined,
                );
                return observe ? head : { rows: head.rows, nextOffset: head.nextOffset };
            }
            const read = archived ? readArchivedPage : readActivePage;
            return read(
                scope,
                readApp,
                assertWorkspace,
                verifyWindow,
                offset,
                observe ? cloudOlderHistoryIntervalMs : undefined,
            );
        },
        projects: earlyReader((state) => state.projects),
        invalidate(scope: string) {
            const state = workspaces.get(scope);
            if (!state) return;
            state.revision++;
            state.activeHead = {};
            state.activePages.clear();
            state.archivedPages.clear();
            state.observedDetails.clear();
            delete state.projects.recent;
            delete state.projects.pending;
        },
        retire: (scope: string) => workspaces.delete(scope),
    };
}
