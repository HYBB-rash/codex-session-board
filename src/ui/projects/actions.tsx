import type { ManagedProject } from "../../extensions/project-management-types";
import { CommandMenu } from "../shared/command-menu";

export type ExistingProjectAction = ManagedProject["actions"][number];

export const actionLabels = {
    rename: "改名",
    changeDirectory: "改登记目录",
    link: "显示在原生目录",
    remove: "移除",
    continue: "继续同步",
} satisfies Record<ExistingProjectAction, string>;
const actionOrder = Object.keys(actionLabels) as ExistingProjectAction[];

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
            name: actionLabels[id],
            dangerous: id === "remove",
        }));
    return (
        <CommandMenu
            {...{ class: "quiet project-more" }}
            label={`${project.name}的操作`}
            commands={commands}
            disabled={disabled}
            onExecute={(command, trigger) => onSelect(command.id, trigger)}
        />
    );
}
ProjectActions.inheritAttrs = false;
