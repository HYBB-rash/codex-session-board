import type { ManagedProject } from "../../extensions/project-management-types";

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
    expanded: boolean;
    disabled: boolean;
    onToggle(): void;
    onSelect(action: ExistingProjectAction, origin: HTMLButtonElement): void;
}

export function ProjectActions(props: ProjectActionProps) {
    const { project, expanded, disabled, onToggle, onSelect } = props;
    const actions = actionOrder.filter((action) => project.actions.includes(action));
    return (
        <div class="project-actions">
            <button
                type="button"
                class="quiet project-more"
                aria-label={`${project.name}的操作`}
                aria-expanded={expanded}
                disabled={disabled || !actions.length}
                onClick={onToggle}>
                ⋯
            </button>
            {expanded && (
                <div class="project-action-list">
                    {actions.map((action) => (
                        <button
                            key={action}
                            type="button"
                            class={[
                                "quiet project-action",
                                { "project-danger": action === "remove" },
                            ]}
                            disabled={disabled}
                            onClick={(event) =>
                                onSelect(action, event.currentTarget as HTMLButtonElement)
                            }>
                            {actionLabels[action]}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
ProjectActions.inheritAttrs = false;
