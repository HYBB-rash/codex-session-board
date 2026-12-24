import type { ManagedProject } from "../../extensions/project-management-types";
import { managerText } from "../../i18n/manager";
import { CommandMenu } from "../shared/command-menu";

export type ExistingProjectAction = ManagedProject["actions"][number];

const actionOrder = [
    "rename",
    "changeDirectory",
    "link",
    "remove",
    "continue",
] as const satisfies readonly ExistingProjectAction[];

interface ProjectActionProps {
    project: ManagedProject;
    disabled: boolean;
    onSelect(action: ExistingProjectAction, trigger: HTMLButtonElement): void;
}

export function ProjectActions({ project, disabled, onSelect }: ProjectActionProps) {
    const commands = actionOrder
        .filter((action) => project.actions.includes(action))
        .map((id) => ({
            id,
            name: managerText(id),
            dangerous: id === "remove",
        }));
    return (
        <CommandMenu
            {...{ class: "quiet project-more" }}
            label={managerText("menu", { name: project.name })}
            commands={commands}
            disabled={disabled}
            onExecute={(command, trigger) => onSelect(command.id, trigger)}
        />
    );
}
ProjectActions.inheritAttrs = false;
