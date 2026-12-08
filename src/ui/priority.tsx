import { computed, defineComponent, type PropType, ref, useId, watch } from "vue";
import {
    type Priority,
    type PriorityFields,
    priorityLevels,
} from "../extensions/priority-types.js";
import type { BoardControls } from "./columns";
import type { BoardSession } from "./session";
import { RadioMenu, usePositionedMenu } from "./shared/positioned-menu";

const labels = { high: "高", medium: "中", low: "低" };
const levels = [...priorityLevels, null].map((id) => ({ id, name: id ? labels[id] : "未设置" }));

type PrioritySave = BoardControls["savePriority"];
type PriorityCard = PriorityFields &
    Pick<BoardSession, "id" | "hostId" | "threadId" | "title" | "cloudSource">;
type PriorityKind = "todo" | "session";

const priorityText = (priority: Priority) => `优先级: ${priority ? labels[priority] : "未设置"}`;
function priorityTarget(card: PriorityCard, kind: PriorityKind) {
    if (card.cloudSource) return { kind: "cloud" as const, id: card.id };
    const id = kind === "todo" ? card.id : card.threadId;
    return id && card.hostId ? { kind, id, hostId: card.hostId } : undefined;
}

interface PriorityFieldProps {
    card: PriorityCard;
    kind: PriorityKind;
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
        const target = priorityTarget(props.card, props.kind);
        if (!save || !target || !revision || saving.value || value === (priority ?? null)) {
            return;
        }
        const edit = { ...revision, ...target, value };
        const previous = attempted;
        const retry =
            previous?.value === value &&
            previous.storeId === edit.storeId &&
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
        kind: { type: String as PropType<PriorityKind>, required: true },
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
            () =>
                !!(
                    props.save &&
                    props.card.priorityRevision &&
                    priorityTarget(props.card, props.kind)
                ),
        );
        watch(editable, (allowed) => {
            if (!allowed && expanded.value) close();
        });

        function open() {
            if (expanded.value || saving.value || !menu.value) return;
            show(props.card.priority ? undefined : "button");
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
                                class="priority-tag priority-entry"
                                type="button"
                                data-action="priority"
                                data-priority={priority}
                                aria-label={`${label}，${title}`}
                                aria-describedby={feedbackId}
                                aria-busy={saving.value}
                                aria-disabled={saving.value}
                                {...triggerBindings(menuId, open)}>
                                {label}
                                <span class="sort-caret" aria-hidden="true">
                                    ▾
                                </span>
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
