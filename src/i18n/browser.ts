import { isLocale, type Preference, resolveLocale } from "./core.js";

export const languageKey = "codex-enhancer.language";

export function readLanguage(): Preference | undefined {
    try {
        const value = localStorage.getItem(languageKey);
        return isLocale(value) ? value : "auto";
    } catch {
        return;
    }
}

export function browserLocale(preference: Preference = "auto", client?: string) {
    return resolveLocale(preference, client, [navigator.language, ...(navigator.languages ?? [])]);
}
