import { shallowRef } from "vue";
import { browserLocale, languageKey, readLanguage } from "../i18n/browser.js";
import { common } from "../i18n/common.js";
import {
    bindLocale,
    getLocale,
    isLocale,
    languages,
    locales,
    onLocale,
    type Preference,
    setLocale,
} from "../i18n/core.js";
import type { MenuGroup } from "./shared/command-menu";

type Surface = "desktop" | "mcp" | "web";

const preference = shallowRef<Preference>("auto");
let mcpLocale: string | undefined;
let active: ReturnType<typeof observeLanguage> | undefined;
let owners = 0;

function select(value: string) {
    if ((value !== "auto" && !isLocale(value)) || value === preference.value) return;
    preference.value = value;
    try {
        localStorage.setItem(languageKey, value);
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
            ...locales.map((id) => ({ id, name: languages[id], lang: id })),
        ],
        choose: select,
    };
}

export function setMcpLocale(value: string | undefined) {
    mcpLocale = value;
    active?.refresh();
}

function observeClientLanguage(refresh: () => void, signal: AbortSignal) {
    const observer = new MutationObserver(refresh);
    function observeRoot() {
        observer.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ["lang"],
        });
        refresh();
    }
    if (document.documentElement) observeRoot();
    else document.addEventListener("DOMContentLoaded", observeRoot, { once: true, signal });
    signal.addEventListener("abort", () => observer.disconnect(), { once: true });
}

function localizePage(surface: Exclude<Surface, "desktop">, signal: AbortSignal) {
    const title = () => {
        document.title = common("board");
        const manifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
        if (surface === "web" && manifest)
            manifest.href = `/manifest.webmanifest?lang=${getLocale()}`;
    };
    title();
    onLocale(title, signal);
}

function observeLanguage(surface: Surface) {
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const refresh = () => {
        const client =
            surface === "desktop"
                ? document.documentElement?.lang
                : surface === "mcp"
                  ? mcpLocale
                  : undefined;
        setLocale(browserLocale(preference.value, client));
    };
    const read = () => {
        preference.value = readLanguage() ?? preference.value;
        refresh();
    };
    bindLocale(shallowRef(getLocale()), signal);
    read();
    window.addEventListener(
        "storage",
        (event) => {
            if (event.key === languageKey || event.key === null) read();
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
    if (surface === "desktop") observeClientLanguage(refresh, signal);
    else localizePage(surface, signal);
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
