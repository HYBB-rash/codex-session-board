import { defineComponent, type PropType, ref, useId } from "vue";
import type { TodoSelection } from "../extensions/todo/types.js";
import { usePositionedMenu } from "./shared/menu-position";
import type { TodoRunSettings } from "./todo-run-settings";

export const TodoRunPicker = defineComponent({
    props: {
        field: { type: String as PropType<keyof TodoSelection>, required: true },
        settings: { type: Object as PropType<TodoRunSettings>, required: true },
    },
    setup(props) {
        const trigger = ref<HTMLButtonElement>();
        const menu = ref<HTMLDivElement>();
        const id = useId();
        const { expanded, show, close, toggle, navigate } = usePositionedMenu(trigger, menu);
        function open() {
            const item = menu.value?.querySelector('[aria-checked="true"]');
            show(item ? '[aria-checked="true"]' : "button");
        }
        return () => {
            const { settings, field } = props;
            const label = field === "model" ? "模型" : "速度";
            const selected = settings.selection[field];
            const value = settings.label(field);
            const qualifier = selected === null && value !== "跟随主机" ? " · 跟随主机" : "";
            const title = `${label}${qualifier}，${value}`;
            return (
                <div class="todo-field">
                    <span class="todo-field-label">
                        {label}
                        {qualifier}
                    </span>
                    <button
                        ref={trigger}
                        type="button"
                        class="todo-picker"
                        data-action={field === "model" ? "todo-model" : "todo-speed"}
                        aria-label={title}
                        title={title}
                        aria-haspopup="menu"
                        aria-controls={id}
                        aria-expanded={expanded.value}
                        disabled={settings.disabled}
                        onClick={() => (expanded.value ? close() : open())}
                        onKeydown={(event) => {
                            if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
                            event.preventDefault();
                            open();
                        }}>
                        <span class="todo-picker-value">{value}</span>
                        <span class="sort-caret" aria-hidden="true">
                            ▾
                        </span>
                    </button>
                    <div
                        ref={menu}
                        id={id}
                        class="sort-menu board-surface todo-options"
                        {...{ popover: "auto" }}
                        role="menu"
                        aria-label={label}
                        onBeforetoggle={toggle}
                        onKeydown={navigate}>
                        {settings.items(field).map((option) => (
                            <button
                                key={option.id ?? ""}
                                class="sort-option"
                                type="button"
                                tabindex={-1}
                                role="menuitemradio"
                                aria-checked={selected === option.id}
                                onClick={() => {
                                    close();
                                    settings.choose(field, option.id);
                                }}>
                                {option.name}
                            </button>
                        ))}
                    </div>
                </div>
            );
        };
    },
});
