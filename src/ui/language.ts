import { shallowRef } from "vue";
import { common } from "../i18n/common.js";
import {
    bindLocale,
    getLocale,
    isLocale,
    languages,
    locales,
    onLocale,
    type Preference,
    resolveLocale,
    setLocale,
} from "../i18n/core.js";
import type { MenuGroup } from "./shared/command-menu";

type Surface = "desktop" | "mcp" | "web";

const storageKey = "codex-enhancer.language";
const preference = shallowRef<Preference>("auto");
let mcpLocale: string | undefined;
let active: ReturnType<typeof observeLanguage> | undefined;
let owners = 0;

function restore() {
    try {
        const value = localStorage.getItem(storageKey);
        preference.value = isLocale(value) ? value : "auto";
    } catch {}
}

function select(value: string) {
    if ((value !== "auto" && !isLocale(value)) || value === preference.value) return;
    preference.value = value;
    try {
        localStorage.setItem(storageKey, value);
    } catch {}
    active?.refresh();
}

export function languageGroup(): MenuGroup {
    return {
        id: "language-filter",
        label: common("language"),
        selected: preference.value,
        options: [
            { id: "auto", name: common("automatic") },
            ...locales.map((id) => ({ id, name: languages[id] })),
        ],
        choose: select,
    };
}

export function setMcpLocale(value: string | undefined) {
    mcpLocale = value;
    active?.refresh();
}

function observeLanguage(surface: Surface) {
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const refresh = () => {
        const client = surface === "desktop" ? document.documentElement.lang : mcpLocale;
        const system = [navigator.language, ...(navigator.languages ?? [])];
        setLocale(resolveLocale(preference.value, client, system));
    };
    const read = () => {
        restore();
        refresh();
    };
    bindLocale(shallowRef(getLocale()), signal);
    read();
    window.addEventListener(
        "storage",
        (event) => {
            if (event.key === storageKey || event.key === null) read();
        },
        { signal },
    );
    window.addEventListener("languagechange", refresh, { signal });
    window.addEventListener(
        "pageshow",
        (event) => {
            if (event.persisted) read();
        },
        { signal },
    );
    if (surface === "desktop") {
        const observer = new MutationObserver(refresh);
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
        signal.addEventListener("abort", () => observer.disconnect(), { once: true });
    } else {
        const title = () => {
            document.title = common("board");
        };
        title();
        onLocale(title, signal);
    }
    return { refresh, dispose: () => lifetime.abort() };
}

export function useLanguage(surface: Surface, signal: AbortSignal) {
    signal.throwIfAborted();
    active ??= observeLanguage(surface);
    owners++;
    signal.addEventListener(
        "abort",
        () => {
            if (--owners > 0) return;
            active?.dispose();
            active = undefined;
        },
        { once: true },
    );
}
