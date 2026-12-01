export function positionMenu(trigger: HTMLElement, menu: HTMLElement) {
    const { top, right, bottom } = trigger.getBoundingClientRect();
    const { width, height } = menu.getBoundingClientRect();
    const below = bottom + 6;
    const preferredTop = below + height <= innerHeight - 8 ? below : top - height - 6;
    menu.style.left = `${Math.max(8, Math.min(right - width, innerWidth - width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(preferredTop, innerHeight - height - 8))}px`;
}
