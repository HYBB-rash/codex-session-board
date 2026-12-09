import { defineComponent, type PropType, ref, useId } from "vue";
import { DropdownArrow, RadioMenu, usePositionedMenu } from "./shared/positioned-menu";
import type { TodoRunSettings } from "./todo-run-settings";

export const runFields = [
    { field: "model", action: "model", label: "模型" },
    { field: "serviceTier", action: "speed", label: "速度" },
] as const;

export const TodoRunPicker = defineComponent({
    props: {
        picker: { type: Object as PropType<(typeof runFields)[number]>, required: true },
        settings: { type: Object as PropType<TodoRunSettings>, required: true },
    },
    setup(props) {
        const trigger = ref<HTMLButtonElement>();
        const id = useId();
        const { show, close, menuBindings, triggerBindings } = usePositionedMenu(trigger);
        const open = () => show();
        return () => {
            const { field, action, label } = props.picker;
            const { settings } = props;
            const { selected, value, items } = settings.field(field);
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
                        class="dropdown-trigger todo-picker"
                        data-action={`todo-${action}`}
                        aria-label={title}
                        title={title}
                        disabled={settings.disabled}
                        {...triggerBindings(id, open)}>
                        <span class="todo-picker-value">{value}</span>
                        <DropdownArrow />
                    </button>
                    <RadioMenu
                        bindings={menuBindings}
                        id={id}
                        label={label}
                        optionsClass="dropdown-wide"
                        options={items}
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
