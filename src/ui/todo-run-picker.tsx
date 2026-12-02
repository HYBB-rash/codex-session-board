import { defineComponent, type PropType, ref, useId } from "vue";
import type { TodoSelection } from "../extensions/todo/types.js";
import { RadioMenu, usePositionedMenu } from "./shared/positioned-menu";
import type { TodoRunSettings } from "./todo-run-settings";

export const TodoRunPicker = defineComponent({
    props: {
        field: { type: String as PropType<keyof TodoSelection>, required: true },
        settings: { type: Object as PropType<TodoRunSettings>, required: true },
    },
    setup(props) {
        const trigger = ref<HTMLButtonElement>();
        const id = useId();
        const { show, close, menuBindings, triggerBindings } = usePositionedMenu(trigger);
        const open = () => show(undefined, "button");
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
                        disabled={settings.disabled}
                        {...triggerBindings(id, open)}>
                        <span class="todo-picker-value">{value}</span>
                        <span class="sort-caret" aria-hidden="true">
                            ▾
                        </span>
                    </button>
                    <RadioMenu
                        bindings={menuBindings}
                        id={id}
                        label={label}
                        optionsClass="todo-options"
                        options={settings.items(field)}
                        selected={selected}
                        choose={(option) => {
                            close();
                            settings.choose(field, option);
                        }}
                    />
                </div>
            );
        };
    },
});
