import {
    type CloudConversation,
    type CloudDirectory,
    type CloudDirectoryCheckpoint,
    type CloudDirectoryScan,
    cloudReplyTime,
    retainCloudReplyTime,
    sameCloudTime,
} from "../../extensions/cloud-directory.js";
import { isCloudRateLimited } from "../../extensions/cloud-rate-limit.js";
import type { DesktopConnection } from "../../extensions/desktop/connection.js";
import type { DesktopAccount, ThreadId } from "../../extensions/desktop/identity.js";
import { type CloudReadCooldown, cloudReadCooldownMs } from "./cloud-read-cooldown.js";

const sameRow = (a: CloudConversation, b: CloudConversation) =>
    a.title === b.title &&
    a.projectId === b.projectId &&
    a.origin === b.origin &&
    a.archived === b.archived &&
    a.running === b.running &&
    sameCloudTime(a.createdAt, b.createdAt) &&
    sameCloudTime(a.updatedAt, b.updatedAt);

function reconcileRows(first: CloudDirectory, second: CloudDirectory) {
    const earlier = new Map(first.conversations.map((row) => [row.id, row]));
    const latest = new Map(second.conversations.map((row) => [row.id, row]));
    const rows = new Map<ThreadId, CloudConversation>();
    const disputed = new Set([...first.conflicts, ...second.conflicts]);
    for (const [id, row] of latest) {
        const prior = earlier.get(id);
        if (prior && sameRow(prior, row) && !disputed.has(id)) rows.set(id, row);
        else disputed.add(id);
    }
    for (const id of earlier.keys()) if (!latest.has(id)) disputed.add(id);
    return { rows, disputed };
}

export type ReconciledCatalog = CloudDirectory & {
    complete: boolean;
    resume?: CloudCatalogResume | undefined;
};

export type CloudCatalogResume =
    | { first?: undefined; checkpoint: CloudDirectoryCheckpoint }
    | { first: CloudDirectory; checkpoint?: CloudDirectoryCheckpoint | undefined };

export function cloudCatalogResumeExpiry(checkedAt: number, now: number) {
    return Math.min(checkedAt + 5 * cloudReadCooldownMs, now + 2 * cloudReadCooldownMs);
}

function canResumeWith(directory: CloudDirectory) {
    return !directory.rateLimited && !directory.issues.length && !directory.conflicts.length;
}

async function readDisputes(
    { rows, disputed }: ReturnType<typeof reconcileRows>,
    read: (id: ThreadId) => Promise<CloudConversation>,
    current: () => void,
    cooldown: CloudReadCooldown,
) {
    for (const id of [...disputed].slice(0, 12)) {
        if (cooldown.paused()) break;
        try {
            const row = await read(id);
            current();
            rows.set(id, row);
            disputed.delete(id);
        } catch (error) {
            current();
            if (isCloudRateLimited(error)) cooldown.pause();
        }
    }
}

export async function reconcileCloudCatalog(
    app: Pick<DesktopConnection, "cloud">,
    account: DesktopAccount,
    current: () => void,
    cooldown: CloudReadCooldown,
    resume?: CloudCatalogResume,
): Promise<ReconciledCatalog> {
    const scan = (checkpoint?: CloudDirectoryCheckpoint) =>
        app.cloud({ action: "directory", ...(checkpoint && { checkpoint }) }, account);
    const initial: CloudDirectoryScan = resume?.first ?? (await scan(resume?.checkpoint));
    const { checkpoint: firstCheckpoint, ...first } = initial;
    current();
    if ("coverage" in first) return { ...first, complete: false };
    if (first.rateLimited) cooldown.pause();
    const completedFirstPass = canResumeWith(first) ? first : undefined;
    if (cooldown.paused())
        return {
            ...first,
            conversations: [],
            complete: false,
            resume: completedFirstPass
                ? { first: completedFirstPass, checkpoint: resume?.checkpoint }
                : firstCheckpoint && { checkpoint: firstCheckpoint },
        };
    const { checkpoint: secondCheckpoint, ...second } = await scan(
        resume?.first ? resume.checkpoint : undefined,
    );
    current();
    if (second.rateLimited) cooldown.pause();
    const compared = reconcileRows(first, second);
    await readDisputes(
        compared,
        (id) => app.cloud({ action: "read", id }, account),
        current,
        cooldown,
    );
    const { rows, disputed } = compared;
    const complete = !cooldown.paused() && !first.issues.length && !second.issues.length;
    const issues = [...new Set([...first.issues, ...second.issues])];
    if (disputed.size) issues.push(`${disputed.size} 条云端会话待核对`);
    return {
        conversations: [...rows.values()],
        projects: second.projects,
        issues,
        conflicts: [...disputed],
        complete,
        resume:
            second.rateLimited && completedFirstPass
                ? { first: completedFirstPass, checkpoint: secondCheckpoint }
                : undefined,
    };
}

export function retainConfirmedCloudCatalog(
    catalog: ReconciledCatalog,
    saved: Pick<CloudDirectory, "conversations" | "projects">,
): CloudDirectory {
    const rows = new Map(catalog.conversations.map((row) => [row.id, row]));
    const unresolved = new Set(catalog.conflicts);
    for (const cached of saved.conversations) {
        const current = rows.get(cached.id);
        if (current) {
            const row =
                current.activity === undefined && cached.activity && sameRow(cached, current)
                    ? cached
                    : current;
            rows.set(cached.id, retainCloudReplyTime(row, cloudReplyTime(cached)));
        } else if (!catalog.complete || unresolved.has(cached.id)) {
            rows.set(cached.id, cached);
        }
    }
    const projects = new Map(
        (catalog.complete ? [] : saved.projects).map((project) => [project.id, project]),
    );
    for (const project of catalog.projects) projects.set(project.id, project);
    return {
        conversations: [...rows.values()],
        projects: [...projects.values()],
        issues: catalog.issues,
        conflicts: catalog.conflicts,
    };
}
