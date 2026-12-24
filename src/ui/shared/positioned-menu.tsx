import { onBeforeUnmount, onUpdated, type Ref, ref, type SetupContext } from "vue";

type MenuElement = Readonly<Ref<HTMLElement | null | undefined>>;

export interface RadioOption<Value extends string = string> {
    id: Value;
    name: string;
    direction?: string;
    lang?: string;
}

interface RadioMenuProps<Value extends string> {
    bindings: ReturnType<typeof usePositionedMenu>["menuBindings"];
    id: string;
    label: string;
    title?: string | undefined;
    options: readonly RadioOption<Value>[];
    selected: Value;
    choose(value: Value): void;
}

export function RadioMenu<Value extends string>(
    props: RadioMenuProps<Value>,
    { slots: { default: leading } }: SetupContext,
) {
    return (
        <DropdownPanel bindings={props.bindings} id={props.id} label={props.label} kind="menu">
            {leading?.()}
            <RadioOptions
                title={props.title}
                options={props.options}
                selected={props.selected}
                choose={props.choose}
            />
        </DropdownPanel>
    );
}

export function DropdownPanel(
    {
        bindings,
        id,
        label,
        kind,
        extraClass,
    }: {
        bindings: ReturnType<typeof usePositionedMenu>["menuBindings"];
        id: string;
        label: string;
        kind: "menu" | "dialog" | "listbox";
        extraClass?: string | undefined;
    },
    { slots: { default: content } }: SetupContext,
) {
    return (
        <div
            {...bindings}
            {...{ popover: "auto", role: kind, "aria-label": label }}
            id={id}
            data-enhancer-dropdown=""
            tabindex={-1}
            class={["dropdown-panel", extraClass]}>
            {content?.()}
        </div>
    );
}

export function RadioOptions<Value extends string>({
    groupId,
    title,
    options,
    selected,
    choose,
}: Pick<RadioMenuProps<Value>, "title" | "options" | "selected" | "choose"> & {
    groupId?: string;
}) {
    return (
        <fieldset class="dropdown-group" id={groupId} data-value={groupId ? selected : undefined}>
            {title && <legend class="dropdown-group-label">{title}</legend>}
            {options.map(({ id, name, direction, lang }) => (
                <button
                    key={id}
                    class="dropdown-option"
                    data-choice=""
                    type="button"
                    tabindex={-1}
                    role="menuitemradio"
                    data-option-id={id}
                    lang={lang}
                    data-direction={direction}
                    aria-checked={selected === id}
                    aria-label={name}
                    onClick={() => choose(id)}>
                    {name}
                </button>
            ))}
        </fieldset>
    );
}

export function DropdownArrow() {
    return <span class="dropdown-arrow" aria-hidden="true" />;
}

export function usePositionedMenu(trigger: MenuElement, align: "start" | "end" = "end") {
    const menu = ref<HTMLDivElement>();
    const expanded = ref(false);
    const active = () => (menu.value?.getRootNode() as Document | ShadowRoot)?.activeElement;

    function place() {
        if (trigger.value && menu.value) positionMenu(trigger.value, menu.value, align);
    }
    function stopPositioning() {
        window.removeEventListener("resize", place);
        window.removeEventListener("scroll", place, true);
    }
    function toggle(event: ToggleEvent) {
        stopPositioning();
        expanded.value = event.newState === "open";
        if (expanded.value) {
            window.addEventListener("resize", place);
            window.addEventListener("scroll", place, true);
        }
    }
    function show(selected = '[aria-checked="true"]', fallback = "[data-choice]:enabled") {
        const panel = menu.value;
        if (!panel || expanded.value || !trigger.value) return;
        panel.showPopover({ source: trigger.value });
        place();
        const target =
            panel.querySelector<HTMLElement>(selected) ??
            panel.querySelector<HTMLElement>(fallback);
        if (target) focusOption(target);
        else panel.focus({ preventScroll: true });
    }
    function close(restore = true) {
        const ownsFocus = menu.value?.contains(active() ?? null) || active() === trigger.value;
        menu.value?.hidePopover();
        if (restore && ownsFocus) trigger.value?.focus({ preventScroll: true });
    }
    function focusOut(event: FocusEvent) {
        const next = event.relatedTarget;
        if (next instanceof Node && (menu.value?.contains(next) || next === trigger.value)) return;
        queueMicrotask(() => {
            const current = active();
            if (
                expanded.value &&
                !menu.value?.contains(current ?? null) &&
                current !== trigger.value
            )
                close(false);
        });
    }
    function dismiss(event: KeyboardEvent) {
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
        } else if (event.key !== "Tab") return false;
        close();
        return true;
    }
    function navigate(event: KeyboardEvent) {
        if (isComposing(event) || !menu.value) return;
        if (dismiss(event)) return;
        const options = [
            ...menu.value.querySelectorAll<HTMLElement>("[data-choice]:not(:disabled)"),
        ];
        const next = nextOption(
            options,
            options.findIndex((option) => option === active()),
            event.key,
        );
        if (!next) return;
        event.preventDefault();
        focusOption(next);
    }
    function triggerBindings(
        id: string,
        open: () => void,
        popup: "menu" | "listbox" | "dialog" = "menu",
    ) {
        return {
            "aria-haspopup": popup,
            "aria-controls": id,
            "aria-expanded": expanded.value,
            onClick: () => (expanded.value ? close() : open()),
            onKeydown: (event: KeyboardEvent) => {
                if (isComposing(event)) return;
                if (expanded.value && dismiss(event)) return;
                if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                event.preventDefault();
                open();
            },
        };
    }
    onBeforeUnmount(() => {
        close(false);
        stopPositioning();
    });
    onUpdated(() => {
        if (expanded.value) place();
    });
    const menuBindings = {
        ref: menu,
        onBeforetoggle: toggle,
        onFocusout: focusOut,
        onKeydown: navigate,
    };
    return { expanded, show, close, dismiss, menu, menuBindings, triggerBindings };
}

export function isComposing(event: KeyboardEvent) {
    return event.isComposing || event.keyCode === 229;
}

function focusOption(option: HTMLElement) {
    option.focus({ preventScroll: true });
    option.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function nextOption<T>(options: readonly T[], index: number, key: string): T | undefined {
    const length = options.length;
    switch (key) {
        case "Home":
            return options[0];
        case "End":
            return options[length - 1];
        case "ArrowDown":
            return options[(index + 1) % length];
        case "ArrowUp":
            return options[index < 0 ? length - 1 : (index + length - 1) % length];
    }
    return undefined;
}

function positionMenu(trigger: HTMLElement, menu: HTMLElement, align: "start" | "end") {
    const { top, left, right, bottom, width } = trigger.getBoundingClientRect();
    const below = innerHeight - bottom - 14;
    const above = top - 14;
    const list = menu.querySelector(".dropdown-list");
    const desired =
        menu.scrollHeight + Math.max(0, (list?.scrollHeight ?? 0) - (list?.clientHeight ?? 0)) + 2;
    const flip = desired > below && above > below;
    menu.style.minWidth = `${Math.min(width, innerWidth - 16)}px`;
    menu.style.maxHeight = `${Math.max(0, flip ? above : below)}px`;
    const size = menu.getBoundingClientRect();
    const start = align === "start" ? left : right - size.width;
    menu.style.left = `${Math.max(8, Math.min(start, innerWidth - size.width - 8))}px`;
    menu.style.top = `${Math.max(8, flip ? top - size.height - 6 : bottom + 6)}px`;
}
