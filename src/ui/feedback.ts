import { type LiveText, onLocale, readText } from "../i18n/core.js";

const messages = new WeakMap<HTMLElement, LiveText>();

export function setFeedback(element: HTMLElement, text: LiveText) {
    messages.set(element, text);
    element.textContent = readText(text);
}

export function bindFeedback(element: HTMLElement, signal: AbortSignal) {
    onLocale(() => {
        const text = messages.get(element);
        if (text !== undefined) element.textContent = readText(text);
    }, signal);
    return (text: LiveText) => setFeedback(element, text);
}
