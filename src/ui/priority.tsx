import { defineComponent, type PropType, ref } from "vue";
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
type PriorityCard = PriorityFields & Pick<BoardSession, "id" | "hostId" | "threadId" | "title">;
type PriorityKind = "todo" | "session";

const priorityText = (priority: Priority) => `优先级: ${priority ? labels[priority] : "未设置"}`;
const targetId = (card: PriorityCard, kind: PriorityKind) =>
    kind === "todo" ? card.id : card.threadId;

interface PriorityFieldProps {
    card: PriorityCard;
    kind: PriorityKind;
    save: PrioritySave | null;
}

export function PriorityField({ card, kind, save }: PriorityFieldProps) {
    return save && card.priorityRevision && card.hostId && targetId(card, kind) ? (
        <PriorityMenu card={card} kind={kind} save={save} />
    ) : (
        <span class="priority-tag" data-priority={card.priority}>
            {priorityText(card.priority ?? null)}
        </span>
    );
}
PriorityField.props = ["card", "kind", "save"];

const PriorityMenu = defineComponent({
    props: {
        card: { type: Object as PropType<PriorityCard>, required: true },
        kind: { type: String as PropType<PriorityKind>, required: true },
        save: { type: Function as PropType<PrioritySave>, required: true },
    },
    setup(props) {
        const trigger = ref<HTMLButtonElement>();
        const { expanded, show, close, menu, menuBindings, triggerBindings } =
            usePositionedMenu(trigger);
        const saving = ref(false);
        const menuId = `priority-${props.kind}-${encodeURIComponent(props.card.hostId ?? "")}-${encodeURIComponent(targetId(props.card, props.kind) ?? "")}`;
        let attempted: Parameters<PrioritySave>[0] | undefined;

        function open() {
            if (expanded.value || saving.value || !menu.value) return;
            show(props.card.priority ? undefined : "button");
        }
        async function choose(value: Priority) {
            close();
            const { hostId, priority, priorityRevision: revision } = props.card;
            const id = targetId(props.card, props.kind);
            if (!hostId || !id || !revision || saving.value || value === (priority ?? null)) return;
            const edit = { ...revision, kind: props.kind, hostId, id, value };
            const previous = attempted;
            const retry =
                previous?.value === value &&
                previous.storeId === edit.storeId &&
                previous.version === edit.version &&
                previous.recordKey === edit.recordKey;
            attempted = { ...edit, operation: retry ? previous.operation : crypto.randomUUID() };
            saving.value = true;
            try {
                if (await props.save(attempted)) attempted = undefined;
            } finally {
                saving.value = false;
            }
        }

        return () => {
            const { title, priority } = props.card;
            const label = priority ? priorityText(priority) : "未设置 · 选择优先级";
            return (
                <>
                    <button
                        ref={trigger}
                        class="priority-tag priority-entry"
                        type="button"
                        data-action="priority"
                        data-priority={priority}
                        aria-label={`${label}，${title}`}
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
                        choose={(level) => void choose(level)}
                    />
                </>
            );
        };
    },
});
