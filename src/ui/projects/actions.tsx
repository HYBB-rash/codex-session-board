import { computed, defineComponent, type PropType } from "vue";
import type { ManagedProject } from "../../extensions/project-management-types";

export const actionLabels = {
    rename: "改名",
    changeDirectory: "改登记目录",
    link: "显示在原生目录",
    remove: "移除",
    continue: "继续同步",
};

const actionOrder: ManagedProject["actions"] = [
    "rename",
    "changeDirectory",
    "link",
    "remove",
    "continue",
];

export const ProjectActions = defineComponent({
    props: {
        project: { type: Object as PropType<ManagedProject>, required: true },
        expanded: { type: Boolean, required: true },
        disabled: { type: Boolean, required: true },
    },
    emits: ["toggle", "select"],
    setup(props, { emit }) {
        const actions = computed(() =>
            actionOrder.filter((action) => props.project.actions.includes(action)),
        );
        return () => (
            <div class="project-actions">
                <button
                    type="button"
                    class="quiet project-more"
                    aria-label={`${props.project.name}的操作`}
                    aria-expanded={props.expanded}
                    disabled={props.disabled || !actions.value.length}
                    onClick={() => emit("toggle")}>
                    ⋯
                </button>
                {props.expanded && (
                    <div class="project-action-list">
                        {actions.value.map((action) => (
                            <button
                                key={action}
                                type="button"
                                class={{
                                    "quiet project-action": true,
                                    "project-danger": action === "remove",
                                }}
                                disabled={props.disabled}
                                onClick={(event) => emit("select", action, event.currentTarget)}>
                                {actionLabels[action]}
                            </button>
                        ))}
                    </div>
                )}
            </div>
        );
    },
});
