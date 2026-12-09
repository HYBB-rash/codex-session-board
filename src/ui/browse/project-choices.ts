import type { CloudProject } from "../../extensions/cloud-directory.js";
import type { Choice } from "../shared/selection";
import type { CatalogProject } from "./scope";

const origins = {
    targetServer: "主机项目",
    targetLegacy: "主机旧项目",
    clientRemote: "本机登记",
};

export const projectSearch = "搜索项目、主机或路径";

type ProjectFacts = {
    id: string;
    name: string;
    host: Choice["group"];
    description: string;
};

export function localProjectFacts(project: CatalogProject, hostName?: string): ProjectFacts {
    const suffix = ` · ${project.hostLabel}`;
    const name =
        project.remote && project.label.endsWith(suffix)
            ? project.label.slice(0, -suffix.length)
            : project.label;
    const host = project.remote
        ? {
              id: project.hostId ?? "remote",
              name: hostName || project.hostLabel || project.hostId || "远程主机",
          }
        : { id: "local", name: "本机" };
    return {
        id: project.id,
        name,
        host,
        description: [project.origin && origins[project.origin], ...project.paths]
            .filter(Boolean)
            .join(" · "),
    };
}

export function cloudProjectFacts({ id, title }: CloudProject): ProjectFacts {
    return { id, name: title, host: { id: "cloud", name: "云端" }, description: "" };
}

export function nativeProjectFacts(
    candidate: { id: string; name: string; path: string },
    host: { id: string; label: string },
): ProjectFacts {
    return {
        id: candidate.id,
        name: candidate.name,
        host: { id: host.id, name: host.label },
        description: candidate.path,
    };
}

export function projectChoices<Value extends string>(
    projects: readonly ProjectFacts[],
    value: (project: ProjectFacts) => Value,
): Choice<Value>[] {
    const identity = (project: ProjectFacts) =>
        JSON.stringify([project.host?.id, project.name, project.description]);
    const counts = new Map<string, number>();
    for (const project of projects) {
        const key = identity(project);
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return projects.map((project) => {
        const description = [
            project.description,
            (counts.get(identity(project)) ?? 0) > 1 && project.id,
        ]
            .filter(Boolean)
            .join(" · ");
        return {
            id: value(project),
            name: project.name,
            ...(project.host && { group: project.host }),
            description,
        };
    });
}
