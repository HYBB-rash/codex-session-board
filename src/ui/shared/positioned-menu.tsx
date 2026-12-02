import { onBeforeUnmount, onUpdated, type Ref, ref, type SetupContext } from "vue";

type MenuElement = Readonly<Ref<HTMLElement | null | undefined>>;

interface RadioMenuProps<Value extends string | null> {
    bindings: ReturnType<typeof usePositionedMenu>["menuBindings"] & {
        onFocusout?: (event: FocusEvent) => void;
    };
    id: string;
    label: string;
    title?: string | undefined;
    optionsClass?: string;
    options: readonly { id: Value; name: string; direction?: string }[];
    selected: Value;
    choose(value: Value): void;
}

export function RadioMenu<Value extends string | null>(
    props: RadioMenuProps<Value>,
    { slots: { default: leading } }: SetupContext,
) {
    return (
        <div
            {...props.bindings}
            id={props.id}
            class={["sort-menu board-surface", props.optionsClass]}
            {...{ popover: "auto" }}
            role="menu"
            aria-label={props.label}>
            {leading?.()}
            <RadioOptions
                title={props.title}
                options={props.options}
                selected={props.selected}
                choose={props.choose}
            />
        </div>
    );
}

export function RadioOptions<Value extends string | null>({
    title,
    options,
    selected,
    choose,
}: Pick<RadioMenuProps<Value>, "title" | "options" | "selected" | "choose">) {
    return (
        <fieldset class="sort-menu-group">
            {title && <legend class="sort-menu-title">{title}</legend>}
            {options.map(({ id, name, direction }) => (
                <button
                    key={id ?? ""}
                    class="sort-option"
                    type="button"
                    tabindex={-1}
                    role="menuitemradio"
                    data-direction={direction}
                    aria-checked={selected === id}
                    onClick={() => choose(id)}>
                    {name}
                </button>
            ))}
        </fieldset>
    );
}

export function usePositionedMenu(trigger: MenuElement) {
    const menu = ref<HTMLDivElement>();
    const expanded = ref(false);

    function place() {
        if (trigger.value && menu.value) positionMenu(trigger.value, menu.value);
    }
    function stopPositioning() {
        window.removeEventListener("resize", place);
        window.removeEventListener("scroll", place, true);
    }
    function toggle(event: ToggleEvent) {
        expanded.value = event.newState === "open";
        if (expanded.value) {
            window.addEventListener("resize", place);
            window.addEventListener("scroll", place, true);
        } else stopPositioning();
    }
    function show(selected = '[aria-checked="true"]', fallback?: "button") {
        if (fallback && !menu.value?.querySelector(selected)) selected = fallback;
        menu.value?.showPopover();
        place();
        menu.value?.querySelector<HTMLElement>(selected)?.focus({ preventScroll: true });
    }
    function close() {
        menu.value?.hidePopover();
        trigger.value?.focus({ preventScroll: true });
    }
    function navigate(event: KeyboardEvent, current = event.target, key = event.key) {
        if (!menu.value || dismissMenu(event, close)) return;
        focusMenuOption(menu.value, event, current, key);
    }
    function triggerBindings(id: string, open: () => void, onKeydown = openOnArrow(open)) {
        return {
            "aria-haspopup": "menu" as const,
            "aria-controls": id,
            "aria-expanded": expanded.value,
            onClick: () => (expanded.value ? close() : open()),
            onKeydown,
        };
    }
    onBeforeUnmount(stopPositioning);
    onUpdated(() => {
        if (expanded.value) place();
    });
    const menuBindings = { ref: menu, onBeforetoggle: toggle, onKeydown: navigate };
    return { expanded, show, close, navigate, menu, menuBindings, triggerBindings };
}

function openOnArrow(open: () => void) {
    return (event: KeyboardEvent) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        open();
    };
}

function focusMenuOption(
    menu: HTMLElement,
    event: KeyboardEvent,
    current: EventTarget | null,
    key: string,
) {
    const options = [...menu.querySelectorAll("button")];
    const currentIndex = options.findIndex((option) => option === current);
    const index = menuOptionIndex(key, currentIndex, options.length);
    const next = index === undefined ? undefined : options[index];
    if (!next) return;
    event.preventDefault();
    next.focus({ preventScroll: true });
}

function dismissMenu(event: KeyboardEvent, close: () => void) {
    if (event.key !== "Escape" && event.key !== "Tab") return false;
    if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
    }
    close();
    return true;
}

function menuOptionIndex(key: string, index: number, length: number) {
    switch (key) {
        case "Home":
            return 0;
        case "End":
            return length - 1;
        case "ArrowDown":
            return (index + 1) % length;
        case "ArrowUp":
            return (index + length - 1) % length;
    }
    return undefined;
}

function positionMenu(trigger: HTMLElement, menu: HTMLElement) {
    const { top, right, bottom } = trigger.getBoundingClientRect();
    const { width, height } = menu.getBoundingClientRect();
    const below = bottom + 6;
    const preferredTop = below + height <= innerHeight - 8 ? below : top - height - 6;
    menu.style.left = `${Math.max(8, Math.min(right - width, innerWidth - width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(preferredTop, innerHeight - height - 8))}px`;
}
