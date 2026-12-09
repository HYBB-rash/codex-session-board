import { defineComponent, ref, type SetupContext, useId, watch } from "vue";
import { DropdownPanel, usePositionedMenu } from "./positioned-menu";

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
                <DropdownPanel
                    bindings={panel.menuBindings}
                    id={id}
                    label={props.label}
                    kind="menu">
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
                </DropdownPanel>
            </>
        );
    },
    { inheritAttrs: false, props: ["label", "commands", "disabled", "onExecute"] },
);
