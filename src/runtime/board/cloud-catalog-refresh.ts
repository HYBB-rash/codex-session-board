import type { CloudDirectory, CloudHistoryWindow } from "../../extensions/cloud-directory.js";
import { isCloudRateLimited } from "../../extensions/cloud-rate-limit.js";
import type { DesktopConnection } from "../../extensions/desktop/connection.js";
import type { DesktopAccount } from "../../extensions/desktop/identity.js";
import { type ReconciledCatalog, reconcileCloudCatalog } from "./cloud-catalog.js";
import type { CloudCatalogueSnapshot } from "./cloud-catalog-store.js";
import { cloudReadCooldownMs, createCloudReadCooldown } from "./cloud-read-cooldown.js";

export type CloudCatalogRefresh = {
    checkedAt: number;
    pausedUntil: number;
    catalog: ReconciledCatalog;
};

type Fresh<T> = { value: T; expiresAt: number };
type WorkspaceRead = {
    cooldown: ReturnType<typeof createCloudReadCooldown>;
    revision: number;
    pending?: Promise<CloudCatalogRefresh>;
    recent?: Fresh<CloudCatalogRefresh>;
    deferred?: Fresh<{ first: CloudDirectory; checkedAt: number }>;
    headPending?: Promise<CloudHistoryWindow>;
    recentHead?: Fresh<CloudHistoryWindow>;
};

const headReuseMs = 3000;

export function createCloudCatalogRefresh(
    stored: (scope: string) => CloudCatalogueSnapshot | null,
    clock = Date.now,
) {
    const workspaces = new Map<string, WorkspaceRead>();
    const fresh = <T>(entry?: Fresh<T>) =>
        entry && clock() < entry.expiresAt ? entry.value : undefined;

    function workspace(scope: string, assertWorkspace: () => void) {
        const state = workspaces.get(scope) ?? {
            cooldown: createCloudReadCooldown(clock),
            revision: 0,
        };
        workspaces.set(scope, state);
        const current = () => {
            if (workspaces.get(scope) !== state) throw new Error("云端工作区设置已变更");
            assertWorkspace();
        };
        current();
        return { state, current };
    }

    function readHead(
        state: WorkspaceRead,
        readApp: () => Promise<CloudHistoryWindow>,
        current: () => void,
    ) {
        const revision = state.revision;
        const pending = readApp()
            .then((value) => {
                current();
                if (state.revision !== revision) throw new Error("云端会话目录已变更");
                state.recentHead = { value, expiresAt: clock() + headReuseMs };
                return value;
            })
            .catch((error: unknown) => {
                current();
                if (isCloudRateLimited(error)) state.cooldown.pause();
                throw error;
            })
            .finally(() => {
                if (state.headPending === pending) delete state.headPending;
            });
        state.headPending = pending;
        return pending;
    }

    async function joinHead(pending: WorkspaceRead["headPending"], current: () => void) {
        try {
            return await pending;
        } catch (error) {
            current();
            if (isCloudRateLimited(error)) throw error;
            return undefined;
        }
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

    async function scan(
        state: WorkspaceRead,
        app: Pick<DesktopConnection, "cloud">,
        owner: DesktopAccount,
        current: () => void,
    ): Promise<CloudCatalogRefresh> {
        const deferred = fresh(state.deferred);
        const checkedAt = deferred?.checkedAt ?? clock();
        const revision = state.revision;
        delete state.deferred;
        let catalog: ReconciledCatalog;
        try {
            current();
            catalog = await reconcileCloudCatalog(
                app,
                owner,
                current,
                state.cooldown,
                deferred?.first,
            );
        } catch (error) {
            current();
            if (!isCloudRateLimited(error)) throw error;
            state.cooldown.pause();
            catalog = paused();
        }
        current();
        const result = { catalog, checkedAt, pausedUntil: state.cooldown.until() };
        if (state.revision !== revision) return result;
        if (catalog.completedFirstPass)
            state.deferred = {
                value: { first: catalog.completedFirstPass, checkedAt },
                expiresAt: clock() + 2 * cloudReadCooldownMs,
            };
        if (catalog.complete && !catalog.conflicts.length)
            state.recent = { value: result, expiresAt: clock() + cloudReadCooldownMs };
        return result;
    }

    return {
        async head(
            scope: string,
            readApp: () => Promise<CloudHistoryWindow>,
            assertWorkspace: () => void,
            verifyWindow: () => Promise<unknown>,
        ) {
            const { state, current } = workspace(scope, assertWorkspace);
            function assertHead(revision: number) {
                current();
                if (state.revision !== revision) throw new Error("云端会话目录已变更");
            }
            async function shared(value: CloudHistoryWindow, revision: number) {
                await verifyWindow();
                assertHead(revision);
                return value;
            }
            const observedRevision = state.revision;
            const existing = state.headPending && (await joinHead(state.headPending, current));
            if (existing) return shared(existing, observedRevision);
            if (state.cooldown.paused()) throw new Error("App cloud history was rate limited");
            const revision = state.revision;
            const recent = fresh(state.recentHead);
            if (recent) return shared(recent, revision);
            const pending = state.headPending;
            const value = await (pending ?? readHead(state, readApp, current));
            assertHead(revision);
            return pending ? shared(value, revision) : value;
        },
        async read(
            scope: string,
            force: boolean,
            app: Pick<DesktopConnection, "cloud">,
            owner: DesktopAccount,
            assertWorkspace: () => void,
        ): Promise<CloudCatalogRefresh> {
            const { state, current } = workspace(scope, assertWorkspace);
            if (state.pending) {
                try {
                    const result = await state.pending;
                    current();
                    return result;
                } catch {
                    current();
                }
            }
            if (state.cooldown.paused())
                return {
                    catalog: paused(),
                    checkedAt: clock(),
                    pausedUntil: state.cooldown.until(),
                };
            const recent = fresh(state.recent);
            if (!force && recent) return remembered(scope, recent);
            delete state.recent;
            state.pending ??= scan(state, app, owner, current).finally(() => {
                delete state.pending;
            });
            const result = await state.pending;
            current();
            return result;
        },
        invalidate(scope: string) {
            const state = workspaces.get(scope);
            if (!state) return;
            state.revision++;
            delete state.recent;
            delete state.deferred;
            delete state.recentHead;
            delete state.headPending;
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
        completedFirstPass: undefined,
    };
}
