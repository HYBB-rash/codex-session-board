import { matchLocale, resolveLocale, setLocale } from "../core.js";

import { chooseCommandLocale } from "./environment.js";

export function commandLocale(env: NodeJS.ProcessEnv, system: string) {
    return chooseCommandLocale({ matchLocale, resolveLocale }, env, system);
}

export function initializeCommandLocale() {
    setLocale(commandLocale(process.env, Intl.DateTimeFormat().resolvedOptions().locale));
}
