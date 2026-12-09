import { defineComponent, ref, type SetupContext, useId, watch } from "vue";
import { usePositionedMenu } from "./positioned-menu";

export interface Command {
    id: string;
    name: string;
    dangerous?: boolean;
}

interface CommandMenuProps<Item extends Command> {
    label: string;
    commands: readonly Item[];
    disabled: boolean;
    onExecute(item: Item, trigger: HTMLButtonElement): void;
}

export const CommandMenu = defineComponent(
    <Item extends Command>(props: CommandMenuProps<Item>, { attrs }: SetupContext) => {
        const id = useId();
        const trigger = ref<HTMLButtonElement>();
        const panel = usePositionedMenu(trigger);
        const unavailable = () => props.disabled || !props.commands.length;
        watch(unavailable, (disabled) => {
            if (disabled && panel.expanded.value) panel.close(false);
        });
        return () => (
            <>
                <button
                    {...attrs}
                    {...panel.triggerBindings(id, () => panel.show())}
                    ref={trigger}
                    type="button"
                    class={["dropdown-trigger", attrs.class]}
                    aria-label={props.label}
                    disabled={unavailable()}>
                    ⋯
                </button>
                <div
                    {...panel.menuBindings}
                    {...{ popover: "auto" }}
                    data-enhancer-dropdown=""
                    id={id}
                    class="dropdown-panel"
                    role="menu"
                    tabindex={-1}
                    aria-label={props.label}>
                    {props.commands.map((item) => (
                        <button
                            type="button"
                            key={item.id}
                            class={[
                                "dropdown-option",
                                "dropdown-command",
                                item.dangerous && "dropdown-danger",
                            ]}
                            role="menuitem"
                            tabindex={-1}
                            data-choice=""
                            onClick={() => {
                                if (unavailable() || !panel.expanded.value || !trigger.value)
                                    return;
                                panel.close();
                                props.onExecute(item, trigger.value);
                            }}>
                            {item.name}
                        </button>
                    ))}
                </div>
            </>
        );
    },
    { inheritAttrs: false, props: ["label", "commands", "disabled", "onExecute"] },
);
