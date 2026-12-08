import type { CloudDirectory } from "../../extensions/cloud-directory.js";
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
};

export function createCloudCatalogRefresh(
    stored: (scope: string) => CloudCatalogueSnapshot | null,
    clock = Date.now,
) {
    const workspaces = new Map<string, WorkspaceRead>();
    const fresh = <T>(entry?: Fresh<T>) =>
        entry && clock() < entry.expiresAt ? entry.value : undefined;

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
        async read(
            scope: string,
            force: boolean,
            app: Pick<DesktopConnection, "cloud">,
            owner: DesktopAccount,
            assertWorkspace: () => void,
        ): Promise<CloudCatalogRefresh> {
            const state = workspaces.get(scope) ?? {
                cooldown: createCloudReadCooldown(clock),
                revision: 0,
            };
            workspaces.set(scope, state);
            const current = () => {
                if (workspaces.get(scope) !== state) throw new Error("云端工作区设置已变更");
                assertWorkspace();
            };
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
