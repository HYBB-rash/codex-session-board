import type {
    CloudConversation,
    CloudHistoryWindow,
    CloudProject,
} from "../../extensions/cloud-directory.js";
import { isCloudRateLimited } from "../../extensions/cloud-rate-limit.js";
import type { DesktopConnection } from "../../extensions/desktop/connection.js";
import type { DesktopAccount, ThreadId } from "../../extensions/desktop/identity.js";
import type { CloudCatalogueSnapshot } from "./authority/ports/window.js";
import {
    type CloudCatalogResume,
    cloudCatalogResumeExpiry,
    type ReconciledCatalog,
    reconcileCloudCatalog,
} from "./cloud-catalog.js";
import { cloudOlderHistoryIntervalMs } from "./cloud-observation.js";
import {
    cloudReadCooldownMs,
    cloudReadPauseError,
    createCloudReadCooldown,
} from "./cloud-read-cooldown.js";

export type CloudCatalogRefresh = {
    checkedAt: number;
    pausedUntil: number;
    catalog: ReconciledCatalog;
};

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
    pending?: Promise<CloudCatalogRefresh>;
    recent?: Fresh<CloudCatalogRefresh>;
    deferred?: Fresh<{ resume: CloudCatalogResume; checkedAt: number }>;
    activeHead: EarlyRead<CloudHistoryWindow>;
    activePages: Map<number, EarlyRead<CloudHistoryWindow>>;
    archivedPages: Map<number, EarlyRead<CloudHistoryWindow>>;
    observedDetails: Map<ThreadId, ObservedRead>;
    projects: EarlyRead<CloudProject[]>;
};

const earlyReadReuseMs = 3000;
const observedHeadReuseMs = 7500;

export function createCloudCatalogRefresh(
    stored: (scope: string) => CloudCatalogueSnapshot | null,
    clock = Date.now,
) {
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

    function remembered(scope: string, recent: CloudCatalogRefresh): CloudCatalogRefresh {
        const snapshot = stored(scope);
        return snapshot?.checkedAt === recent.checkedAt
            ? {
                  ...recent,
                  catalog: {
                      ...recent.catalog,
                      conversations: snapshot.conversations,
                      projects: snapshot.projects,
                  },
              }
            : recent;
    }

    async function checkRecovery(
        state: WorkspaceRead,
        app: Pick<DesktopConnection, "cloud">,
        owner: DesktopAccount,
        current: () => void,
    ) {
        if (state.lastHealthyReadStartedAt >= state.cooldown.until()) return;
        const startedAt = clock();
        const head = await app.cloud(
            { action: "history", archived: false, offset: 0, observe: true },
            owner,
        );
        current();
        recordHealthyRead(state, head.readStartedAt ?? startedAt);
    }

    async function scan(
        state: WorkspaceRead,
        app: Pick<DesktopConnection, "cloud">,
        owner: DesktopAccount,
        current: () => void,
    ): Promise<CloudCatalogRefresh> {
        const deferred = fresh(state.deferred);
        const checkedAt = deferred?.checkedAt ?? clock();
        const revision = state.revision;
        let catalog: ReconciledCatalog;
        try {
            current();
            await checkRecovery(state, app, owner, current);
            current();
            if (state.cooldown.paused()) throw cloudReadPauseError(state.cooldown.until());
            catalog = await reconcileCloudCatalog(
                app,
                owner,
                current,
                state.cooldown,
                deferred?.resume,
            );
            delete state.deferred;
        } catch (error) {
            current();
            if (!isCloudRateLimited(error)) throw error;
            state.cooldown.pauseAfter(error);
            catalog = paused();
        }
        current();
        const result = { catalog, checkedAt, pausedUntil: state.cooldown.until() };
        if (state.revision !== revision) return result;
        if (catalog.resume)
            state.deferred = {
                value: { resume: catalog.resume, checkedAt },
                expiresAt: cloudCatalogResumeExpiry(checkedAt, clock()),
            };
        if (catalog.complete && !catalog.conflicts.length)
            state.recent = { value: result, expiresAt: clock() + cloudReadCooldownMs };
        return result;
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
        async read(
            scope: string,
            force: boolean,
            app: Pick<DesktopConnection, "cloud">,
            owner: DesktopAccount,
            assertWorkspace: () => void,
            accept?: (
                result: CloudCatalogRefresh,
                assertCurrent: () => void,
            ) => Promise<CloudCatalogRefresh>,
        ): Promise<CloudCatalogRefresh> {
            const { state, current } = workspace(scope, assertWorkspace);
            const deliver = (result: CloudCatalogRefresh) => {
                current();
                return accept ? accept(result, current) : result;
            };
            if (state.pending) {
                try {
                    const result = await state.pending;
                    return deliver(result);
                } catch {
                    current();
                }
            }
            if (state.cooldown.paused())
                return deliver({
                    catalog: paused(),
                    checkedAt: clock(),
                    pausedUntil: state.cooldown.until(),
                });
            const recent = fresh(state.recent);
            if (!force && recent) return deliver(remembered(scope, recent));
            delete state.recent;
            state.pending ??= scan(state, app, owner, current).finally(() => {
                delete state.pending;
            });
            return deliver(await state.pending);
        },
        invalidate(scope: string) {
            const state = workspaces.get(scope);
            if (!state) return;
            state.revision++;
            delete state.recent;
            delete state.deferred;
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

function paused(): ReconciledCatalog {
    return {
        conversations: [],
        projects: [],
        issues: [],
        conflicts: [],
        complete: false,
    };
}
