import { computed, defineComponent, type PropType, ref, useId, watch } from "vue";
import {
    type Priority,
    type PriorityFields,
    priorityLevels,
} from "../extensions/priority-types.js";
import type { BoardControls } from "./columns";
import type { BoardSession } from "./session";
import { DropdownArrow, RadioMenu, usePositionedMenu } from "./shared/positioned-menu";

const labels = { high: "高", medium: "中", low: "低" };
const levels = [...priorityLevels, null].map((id) => ({ id, name: id ? labels[id] : "未设置" }));

type PrioritySave = BoardControls["savePriority"];
type PriorityCard = PriorityFields &
    Pick<BoardSession, "id" | "hostId" | "threadId" | "title" | "cloudSource">;

const priorityText = (priority: Priority) => `优先级: ${priority ? labels[priority] : "未设置"}`;
function priorityTarget(card: PriorityCard) {
    const record = card.priorityRevision?.recordKey;
    if (card.cloudSource)
        return record === card.id && card.cloudSource !== "unknown"
            ? { kind: "cloud" as const, id: card.id }
            : undefined;
    const { hostId, threadId } = card;
    return hostId && threadId && record === `session.${threadId}`
        ? { kind: "session" as const, id: threadId, hostId }
        : undefined;
}

interface PriorityFieldProps {
    card: PriorityCard;
    save: PrioritySave | null;
}

function usePrioritySave(props: Readonly<PriorityFieldProps>) {
    const saving = ref(false);
    const error = ref("");
    let attempted: Parameters<PrioritySave>[0] | undefined;
    watch(
        () => props.card.priority,
        () => {
            error.value = "";
        },
    );

    async function choose(value: Priority) {
        const { priority, priorityRevision: revision } = props.card;
        const { save } = props;
        const target = priorityTarget(props.card);
        if (!save || !target || !revision || saving.value || value === (priority ?? null)) {
            return;
        }
        const edit = { ...revision, ...target, value };
        const previous = attempted;
        const retry =
            previous?.value === value &&
            previous.editScope === edit.editScope &&
            previous.version === edit.version &&
            previous.recordKey === edit.recordKey;
        attempted = { ...edit, operation: retry ? previous.operation : crypto.randomUUID() };
        saving.value = true;
        error.value = "";
        try {
            const failure = await save(attempted);
            if (!failure) attempted = undefined;
            else if ((props.card.priority ?? null) !== value) error.value = failure;
        } finally {
            saving.value = false;
        }
    }
    return { choose, saving, error };
}

export const PriorityField = defineComponent({
    props: {
        card: { type: Object as PropType<PriorityCard>, required: true },
        save: { type: [Function, null] as PropType<PrioritySave | null>, required: true },
    },
    setup(props) {
        const trigger = ref<HTMLButtonElement>();
        const { expanded, show, close, menu, menuBindings, triggerBindings } =
            usePositionedMenu(trigger);
        const { choose, saving, error } = usePrioritySave(props);
        const menuId = `priority-${useId()}`;
        const feedbackId = `${menuId}-feedback`;
        const editable = computed(
            () => !!(props.save && props.card.priorityRevision && priorityTarget(props.card)),
        );
        watch(editable, (allowed) => {
            if (!allowed && expanded.value) close();
        });

        function open() {
            if (expanded.value || saving.value || !menu.value) return;
            show(props.card.priority ? undefined : "[data-choice]");
        }

        return () => {
            const { title, priority } = props.card;
            const label = priority ? priorityText(priority) : "未设置 · 选择优先级";
            return (
                <>
                    {editable.value ? (
                        <>
                            <button
                                ref={trigger}
                                class="dropdown-trigger priority-tag priority-entry"
                                type="button"
                                data-action="priority"
                                data-priority={priority}
                                aria-label={`${label}，${title}`}
                                aria-describedby={feedbackId}
                                aria-busy={saving.value}
                                aria-disabled={saving.value}
                                {...triggerBindings(menuId, open)}>
                                {label}
                                <DropdownArrow />
                            </button>
                            <RadioMenu
                                bindings={menuBindings}
                                id={menuId}
                                label={`${title}的优先级`}
                                options={levels}
                                selected={priority ?? null}
                                choose={(level) => {
                                    close();
                                    void choose(level);
                                }}
                            />
                        </>
                    ) : (
                        <span class="priority-tag" data-priority={priority}>
                            {priorityText(priority ?? null)}
                        </span>
                    )}
                    <span class="priority-feedback" id={feedbackId} role="status">
                        {error.value}
                    </span>
                </>
            );
        };
    },
});
