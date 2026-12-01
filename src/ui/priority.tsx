import { defineComponent, onBeforeUnmount, onUpdated, type PropType, ref } from "vue";
import {
    type Priority,
    type PriorityFields,
    priorityLevels,
} from "../extensions/priority-types.js";
import type { BoardControls } from "./columns";
import { positionMenu } from "./shared/menu-position";

const labels = { high: "高", medium: "中", low: "低" };
const levels = [...priorityLevels, null];

export function PriorityTag({ priority }: PriorityFields) {
    return priority ? (
        <span class="priority-tag" data-priority={priority}>
            优先级: {labels[priority]}
        </span>
    ) : null;
}

type PrioritySave = BoardControls["savePriority"];

function menuOptionIndex(event: KeyboardEvent, menu: HTMLElement) {
    const choices = [...menu.querySelectorAll("button")];
    const index = choices.indexOf(event.target as HTMLButtonElement);
    const { length } = choices;
    switch (event.key) {
        case "Home":
            return choices[0];
        case "End":
            return choices.at(-1);
        case "ArrowDown":
            return choices[(index + 1) % length];
        case "ArrowUp":
            return choices[(index + length - 1) % length];
    }
    return undefined;
}

export const PriorityMenu = defineComponent({
    props: {
        card: { type: Object as PropType<PriorityFields>, required: true },
        kind: { type: String as PropType<"todo" | "session">, required: true },
        hostId: { type: String, required: true },
        cardId: { type: String, required: true },
        title: { type: String, required: true },
        save: { type: Function as PropType<PrioritySave>, required: true },
    },
    setup(props) {
        const trigger = ref<HTMLButtonElement>();
        const menu = ref<HTMLDivElement>();
        const expanded = ref(false);
        const saving = ref(false);
        const menuId = `priority-${props.kind}-${encodeURIComponent(props.hostId)}-${props.cardId}`;
        let attempted: Parameters<PrioritySave>[0] | undefined;

        function place() {
            if (trigger.value && menu.value) positionMenu(trigger.value, menu.value);
        }
        function listen() {
            window.addEventListener("resize", place);
            window.addEventListener("scroll", place, true);
        }
        function unlisten() {
            window.removeEventListener("resize", place);
            window.removeEventListener("scroll", place, true);
        }
        onBeforeUnmount(unlisten);
        onUpdated(() => {
            if (!props.card.priorityRevision) menu.value?.hidePopover();
            else if (expanded.value) place();
        });

        function toggle(event: ToggleEvent) {
            expanded.value = event.newState === "open";
            if (expanded.value) listen();
            else unlisten();
        }
        function open() {
            if (expanded.value || saving.value || !props.card.priorityRevision || !menu.value)
                return;
            menu.value.showPopover();
            place();
            menu.value
                .querySelector<HTMLButtonElement>('[aria-checked="true"]')
                ?.focus({ preventScroll: true });
        }
        function close() {
            menu.value?.hidePopover();
            trigger.value?.focus({ preventScroll: true });
        }
        function navigate(event: KeyboardEvent) {
            if (!menu.value) return;
            if (event.key === "Escape" || event.key === "Tab") {
                if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                }
                close();
                return;
            }
            const option = menuOptionIndex(event, menu.value);
            if (!option) return;
            event.preventDefault();
            option.focus({ preventScroll: true });
        }
        async function choose(value: Priority) {
            close();
            const revision = props.card.priorityRevision;
            if (!revision || saving.value || value === (props.card.priority ?? null)) return;
            const edit = {
                ...revision,
                kind: props.kind,
                hostId: props.hostId,
                id: props.cardId,
                value,
            };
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
                        aria-label={`修改优先级：${props.title}`}
                        aria-haspopup="menu"
                        aria-controls={menuId}
                        aria-expanded={expanded.value}
                        aria-busy={saving.value}
                        onClick={() => (expanded.value ? close() : open())}
                        onKeydown={(event) => {
                            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                            event.preventDefault();
                            open();
                        }}>
                        优先级{" "}
                        <span class="sort-caret" aria-hidden="true">
                            ▾
                        </span>
                    </button>
                    <div
                        ref={menu}
                        id={menuId}
                        class="sort-menu"
                        {...{ popover: "auto" }}
                        role="menu"
                        aria-label={`${props.title}的优先级`}
                        onBeforetoggle={toggle}
                        onKeydown={navigate}>
                        {levels.map((level) => (
                            <button
                                key={level ?? "unset"}
                                class="sort-option"
                                type="button"
                                tabindex={-1}
                                role="menuitemradio"
                                aria-checked={(props.card.priority ?? null) === level}
                                onClick={() => void choose(level)}>
                                {level ? labels[level] : "未设置"}
                            </button>
                        ))}
                    </div>
                </>
            ) : null;
    },
});
