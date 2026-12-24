import type { CloudProject } from "../../extensions/cloud-directory.js";
import { common } from "../../i18n/common.js";
import { scopeText } from "../../i18n/scope.js";
import type { Choice } from "../shared/selection";
import type { CatalogProject } from "./scope";

export const projectSearch = () => scopeText("search");

type ProjectFacts = {
    id: string;
    name: string;
    orderName?: string;
    host: NonNullable<Choice["group"]>;
    description: string;
    source?: string;
};

export function localProjectFacts(project: CatalogProject): ProjectFacts {
    const suffix = ` · ${project.hostLabel}`;
    const name =
        project.remote && project.label.endsWith(suffix)
            ? project.label.slice(0, -suffix.length)
            : project.label;
    const host = project.remote
        ? {
              id: project.hostId ?? "remote",
              get name() {
                  return project.hostLabel || project.hostId || scopeText("remote");
              },
          }
        : {
              id: "local",
              get name() {
                  return scopeText("local");
              },
          };
    return {
        id: project.id,
        name,
        host,
        source: JSON.stringify([project.origin, ...project.paths]),
        get description() {
            return [project.origin && scopeText(project.origin), ...project.paths]
                .filter(Boolean)
                .join(" · ");
        },
    };
}

export function cloudProjectFacts({ id, title, titleMissing }: CloudProject): ProjectFacts {
    return {
        id,
        get name() {
            return titleMissing ? common("untitledProject") : title;
        },
        orderName: title,
        host: { id: "cloud", name: "ChatGPT" },
        description: "",
    };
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
        JSON.stringify([
            project.host.id,
            project.orderName ?? project.name,
            project.source ?? project.description,
        ]);
    const counts = new Map<string, number>();
    for (const project of projects) {
        const key = identity(project);
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return projects.map((project) => {
        const duplicate = (counts.get(identity(project)) ?? 0) > 1;
        return {
            id: value(project),
            get name() {
                return project.name;
            },
            ...(project.orderName !== undefined && { orderName: project.orderName }),
            group: project.host,
            get description() {
                return [project.description, duplicate && project.id].filter(Boolean).join(" · ");
            },
        };
    });
}
