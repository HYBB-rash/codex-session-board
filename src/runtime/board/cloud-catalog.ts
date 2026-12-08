import {
    type CloudConversation,
    type CloudDirectory,
    sameCloudTime,
} from "../../extensions/cloud-directory.js";
import type { DesktopConnection } from "../../extensions/desktop/connection.js";
import type { DesktopAccount, ThreadId } from "../../extensions/desktop/identity.js";

const sameRow = (a: CloudConversation, b: CloudConversation) =>
    a.title === b.title &&
    a.projectId === b.projectId &&
    a.origin === b.origin &&
    a.archived === b.archived &&
    a.running === b.running &&
    sameCloudTime(a.createdAt, b.createdAt) &&
    sameCloudTime(a.updatedAt, b.updatedAt);

function retainDetail(row: CloudConversation, cached?: CloudConversation) {
    return cached?.activity && sameRow(cached, row) ? cached : row;
}

function reconcileRows(first: CloudDirectory, second: CloudDirectory, previous?: CloudDirectory) {
    const earlier = new Map(first.conversations.map((row) => [row.id, row]));
    const latest = new Map(second.conversations.map((row) => [row.id, row]));
    const saved = new Map(previous?.conversations.map((row) => [row.id, row]));
    const complete = !first.issues.length && !second.issues.length;
    const rows = complete ? new Map<ThreadId, CloudConversation>() : new Map(saved);
    const disputed = new Set([...first.conflicts, ...second.conflicts]);
    for (const [id, row] of latest) {
        const prior = earlier.get(id);
        if (prior && sameRow(prior, row) && !disputed.has(id))
            rows.set(id, retainDetail(row, saved.get(id)));
        else disputed.add(id);
    }
    for (const id of earlier.keys()) if (!latest.has(id)) disputed.add(id);
    for (const id of disputed) {
        const fallback = saved.get(id);
        if (fallback) rows.set(id, fallback);
    }
    return { rows, disputed, complete };
}

export async function reconcileCloudCatalog(
    app: Pick<DesktopConnection, "cloud">,
    account: DesktopAccount,
    current: () => void,
    previous?: CloudDirectory,
): Promise<CloudDirectory> {
    const first = await app.cloud({ action: "directory" }, account);
    current();
    const second = await app.cloud({ action: "directory" }, account);
    current();
    const { rows, disputed, complete } = reconcileRows(first, second, previous);
    let unread = disputed.size;
    for (const id of [...disputed].slice(0, 12)) {
        try {
            const row = await app.cloud({ action: "read", id }, account);
            current();
            rows.set(id, row);
            unread--;
        } catch {
            current();
        }
    }
    const projects = new Map(
        complete ? [] : previous?.projects.map((project) => [project.id, project]),
    );
    for (const project of second.projects) projects.set(project.id, project);
    const issues = [...new Set([...first.issues, ...second.issues])];
    if (unread) issues.push(`${unread} 条云端会话待核对`);
    return {
        conversations: [...rows.values()],
        projects: [...projects.values()],
        issues,
        conflicts: [],
    };
}
