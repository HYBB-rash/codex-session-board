import { onBeforeUnmount, onUpdated, type Ref, ref } from "vue";

type MenuElement = Readonly<Ref<HTMLElement | null | undefined>>;

export function usePositionedMenu(trigger: MenuElement, menu: MenuElement) {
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
    function show(selected = '[aria-checked="true"]') {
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
    onBeforeUnmount(stopPositioning);
    onUpdated(() => {
        if (expanded.value) place();
    });
    return { expanded, toggle, show, close, navigate };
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
