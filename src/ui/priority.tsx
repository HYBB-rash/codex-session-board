import { defineComponent, onUpdated, type PropType, ref } from "vue";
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

export function PriorityTag({ priority }: PriorityFields) {
    return priority ? (
        <span class="priority-tag" data-priority={priority}>
            优先级: {labels[priority]}
        </span>
    ) : null;
}

type PrioritySave = BoardControls["savePriority"];
type PriorityCard = PriorityFields & Pick<BoardSession, "id" | "hostId" | "threadId" | "title">;

export const PriorityMenu = defineComponent({
    props: {
        card: { type: Object as PropType<PriorityCard>, required: true },
        kind: { type: String as PropType<"todo" | "session">, required: true },
        save: { type: Function as PropType<PrioritySave>, required: true },
    },
    setup(props) {
        const trigger = ref<HTMLButtonElement>();
        const { expanded, show, close, menu, menuBindings, triggerBindings } =
            usePositionedMenu(trigger);
        const saving = ref(false);
        const targetId = () => (props.kind === "todo" ? props.card.id : props.card.threadId);
        const menuId = `priority-${props.kind}-${encodeURIComponent(props.card.hostId ?? "")}-${targetId()}`;
        let attempted: Parameters<PrioritySave>[0] | undefined;

        onUpdated(() => {
            if (!props.card.priorityRevision) menu.value?.hidePopover();
        });

        function open() {
            if (expanded.value || saving.value || !props.card.priorityRevision || !menu.value)
                return;
            show();
        }
        async function choose(value: Priority) {
            close();
            const { hostId, priority, priorityRevision: revision } = props.card;
            const id = targetId();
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

        return () =>
            props.card.priorityRevision ? (
                <>
                    <button
                        ref={trigger}
                        class="row-action priority-entry"
                        type="button"
                        data-action="priority"
                        aria-label={`修改优先级：${props.card.title}`}
                        aria-busy={saving.value}
                        {...triggerBindings(menuId, open)}>
                        优先级{" "}
                        <span class="sort-caret" aria-hidden="true">
                            ▾
                        </span>
                    </button>
                    <RadioMenu
                        bindings={menuBindings}
                        id={menuId}
                        label={`${props.card.title}的优先级`}
                        options={levels}
                        selected={props.card.priority ?? null}
                        choose={(level) => void choose(level)}
                    />
                </>
            ) : null;
    },
});
