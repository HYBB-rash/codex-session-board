import { matchLocale, resolveLocale, setLocale } from "../core.js";

export function commandLocale(env: NodeJS.ProcessEnv, system: string) {
    const {
        LC_ALL,
        LC_MESSAGES,
        LANG,
        LANGUAGE,
        CODEX_ENHANCER_LANGUAGE,
        CODEX_ENHANCER_UI_LANGUAGES: native,
    } = env;
    const posix = LC_ALL || LC_MESSAGES || LANG;

    const preferred = !native && !/^(?:C|POSIX)(?:\.|$)/i.test(posix ?? "") ? LANGUAGE : undefined;
    return resolveLocale(matchLocale(CODEX_ENHANCER_LANGUAGE), undefined, [
        ...(native || preferred || "").split(":"),
        posix || system,
    ]);
}

export function initializeCommandLocale() {
    setLocale(commandLocale(process.env, Intl.DateTimeFormat().resolvedOptions().locale));
}
