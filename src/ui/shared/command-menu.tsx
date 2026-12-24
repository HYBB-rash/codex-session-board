import { defineComponent, onBeforeUpdate, ref, type SetupContext, useId, watch } from "vue";
import { DropdownPanel, RadioOptions, usePositionedMenu } from "./positioned-menu";

export interface Command {
    id: string;
    name: string;
    dangerous?: boolean;
    disabled?: boolean;
    valid?(): boolean;
}

function preventRepeatedEnter(event: KeyboardEvent) {
    if (event.repeat && event.key === "Enter") event.preventDefault();
}

interface CommandMenuProps<Item extends Command> {
    label: string;
    commands: readonly Item[];
    disabled: boolean;
    onExecute(item: Item, trigger: HTMLButtonElement): void;
}

export const CommandMenu = defineComponent(
    <Item extends Command>(
        props: CommandMenuProps<Item>,
        { attrs, slots: { default: content } }: SetupContext,
    ) => {
        const id = `command-${attrs["data-action"] ?? "menu"}-${useId()}`;
        const trigger = ref<HTMLButtonElement>();
        const panel = usePositionedMenu(trigger);
        const unavailable = () => props.disabled || !props.commands.length;
        let opened: readonly Item[] = [];
        function open() {
            if (unavailable() || panel.expanded.value) return;
            opened = props.commands;
            panel.show();
        }
        function execute(item: Item, index: number) {
            if (unavailable() || item.disabled || !panel.expanded.value || !trigger.value) return;
            const selected = opened[index];
            panel.close();
            if (selected?.id !== item.id || selected.disabled || selected.valid?.() === false)
                return;
            props.onExecute(item, trigger.value);
        }
        onBeforeUpdate(() => {
            if (!panel.expanded.value) return;
            const changed =
                opened.length !== props.commands.length ||
                opened.some((item, index) => {
                    const next = props.commands[index];
                    return (
                        item.id !== next?.id ||
                        item.disabled !== next.disabled ||
                        item.valid?.() === false
                    );
                });
            if (changed || unavailable()) panel.close(!unavailable());
        });
        return () => (
            <>
                <button
                    {...attrs}
                    {...panel.triggerBindings(id, open)}
                    ref={trigger}
                    type="button"
                    class="dropdown-trigger"
                    aria-label={props.label}
                    {...{ onKeydownCapture: preventRepeatedEnter }}
                    disabled={unavailable()}>
                    {content?.() ?? "⋯"}
                </button>
                <DropdownPanel
                    bindings={panel.menuBindings}
                    id={id}
                    label={props.label}
                    kind="menu">
                    {props.commands.map((item, index) => (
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
                            data-command={item.id}
                            disabled={item.disabled}
                            onKeydown={preventRepeatedEnter}
                            onClick={() => execute(item, index)}>
                            {item.name}
                        </button>
                    ))}
                </DropdownPanel>
            </>
        );
    },
    { inheritAttrs: false, props: ["label", "commands", "disabled", "onExecute"] },
);

export interface MenuGroup {
    id: string;
    label: string;
    options: readonly { id: string; name: string }[];
    selected: string;
    choose(value: string): void;
}

interface OptionsMenuProps {
    id: string;
    label: string;
    groups: MenuGroup[];
    disabled: boolean;
    action?: { id: string; name: string; execute(): void } | undefined;
}

export const OptionsMenu = defineComponent(
    (props: OptionsMenuProps, { attrs, slots: { default: content } }: SetupContext) => {
        const id = useId();
        const trigger = ref<HTMLButtonElement>();
        const panel = usePositionedMenu(trigger);
        watch(
            () => props.disabled,
            (disabled) => {
                if (disabled && panel.expanded.value) panel.close(false);
            },
        );
        onBeforeUpdate(() => {
            const node = panel.menu.value;
            if (!node || !panel.expanded.value) return;
            const focus = (node.getRootNode() as ShadowRoot | Document).activeElement;
            if (!focus || !node.contains(focus) || focus === node) return;
            const id = focus.getAttribute("data-option-id");
            const group = props.groups.find((item) => item.id === focus.closest("fieldset")?.id);
            if (id ? !group?.options.some((item) => item.id === id) : focus.id !== props.action?.id)
                panel.close();
        });
        function run(action: () => void) {
            if (!panel.expanded.value || props.disabled) return;
            panel.close();
            action();
        }
        return () => (
            <>
                <button
                    {...attrs}
                    {...panel.triggerBindings(id, () => panel.show())}
                    type="button"
                    class={["quiet", attrs.class]}
                    disabled={props.disabled}
                    id={props.id}
                    title={props.label}
                    aria-label={props.label}
                    ref={trigger}>
                    {content?.()}
                </button>
                <DropdownPanel
                    bindings={panel.menuBindings}
                    id={id}
                    kind="menu"
                    label={props.label}
                    extraClass="options-menu">
                    {props.groups.map((group) => (
                        <RadioOptions
                            key={group.id}
                            groupId={group.id}
                            title={group.label}
                            options={group.options}
                            selected={group.selected}
                            choose={(value) => run(() => group.choose(value))}
                        />
                    ))}
                    {props.action && (
                        <button
                            id={props.action.id}
                            role="menuitem"
                            data-choice=""
                            tabindex={-1}
                            type="button"
                            class="dropdown-option"
                            onClick={() => run(() => props.action?.execute())}>
                            {props.action.name}
                        </button>
                    )}
                </DropdownPanel>
            </>
        );
    },
    { inheritAttrs: false, props: ["id", "label", "groups", "disabled", "action"] },
);
