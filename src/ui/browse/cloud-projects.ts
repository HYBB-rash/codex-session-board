import { type CloudProject, cloudProjectKey } from "../../extensions/cloud-directory.js";

export const cloudDefaultProject = "cloud-default";
export const cloudProjectFilter = (id: string) => `project:${cloudProjectKey(id)}`;

export function isCloudProjectFilter(value: string) {
    return value === cloudDefaultProject || value.startsWith('project:["chatgpt",');
}

export function labelledCloudProjects(projects: readonly CloudProject[]) {
    const counts = new Map<string, number>();
    for (const { title } of projects) counts.set(title, (counts.get(title) ?? 0) + 1);
    return projects.map(({ id, title }) => ({
        id,
        label: counts.get(title) === 1 ? title : `${title} · ${id}`,
    }));
}
