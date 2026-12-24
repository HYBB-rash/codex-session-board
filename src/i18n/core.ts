export const languages = {
    "en-US": "English",
    "zh-CN": "简体中文",
} as const;
export type Locale = keyof typeof languages;
export type Preference = Locale | "auto";
export const locales = Object.keys(languages) as Locale[];
const fallback: Locale = "en-US";

export function isLocale(value: unknown): value is Locale {
    return typeof value === "string" && Object.hasOwn(languages, value);
}

function languageScript(tag: string) {
    const { language, script } = new Intl.Locale(tag).maximize();
    return `${language}-${script}`;
}

const variants = new Map<string, Locale>();
for (const locale of locales) {
    const key = languageScript(locale);
    if (!variants.has(key)) variants.set(key, locale);
}

export function matchLocale(raw: unknown): Locale | undefined {
    if (typeof raw !== "string") return;
    try {
        const tag = new Intl.Locale(
            raw
                .trim()
                .replace(/[.@].*$/, "")
                .replaceAll("_", "-"),
        );
        if (!tag.language || tag.language === "und") return;
        return isLocale(tag.baseName) ? tag.baseName : variants.get(languageScript(tag.baseName));
    } catch {
        return;
    }
}

export function resolveLocale(preference: unknown, client: unknown, system: unknown): Locale {
    if (isLocale(preference)) return preference;
    const preferred = matchLocale(client);
    if (preferred) return preferred;
    for (const tag of Array.isArray(system) ? system : [system]) {
        const locale = matchLocale(tag);
        if (locale) return locale;
    }
    return fallback;
}

let current: { value: Locale } = { value: fallback };
const listeners = new Set<() => void>();

export function bindLocale(cell: { value: Locale }, signal: AbortSignal) {
    signal.throwIfAborted();
    current = cell;
    signal.addEventListener(
        "abort",
        () => {
            if (current === cell) current = { value: cell.value };
        },
        { once: true },
    );
}

export function getLocale() {
    return current.value;
}

export function setLocale(locale: Locale) {
    if (current.value === locale) return;
    current.value = locale;
    for (const update of listeners) update();
}

export function onLocale(update: () => void, signal: AbortSignal) {
    if (signal.aborted) return;
    listeners.add(update);
    signal.addEventListener("abort", () => listeners.delete(update), { once: true });
}

function cached<T>(make: (locale: Locale) => T) {
    const cache = new Map<Locale, T>();
    return (locale: Locale) => {
        const value = cache.get(locale) ?? make(locale);
        cache.set(locale, value);
        return value;
    };
}
const numbers = cached((locale) => new Intl.NumberFormat(locale));
const lists = cached(
    (locale) => new Intl.ListFormat(locale, { type: "conjunction", style: "short" }),
);
export function formatList(values: string[]) {
    return lists(getLocale()).format(values);
}
const plurals = cached((locale) => new Intl.PluralRules(locale));
const dateTimes = cached(
    (locale) =>
        new Intl.DateTimeFormat(locale, {
            year: "numeric",
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
        }),
);

export function formatNumber(n: number) {
    return numbers(getLocale()).format(n);
}

export function formatDateTime(milliseconds: number) {
    return dateTimes(getLocale()).format(milliseconds);
}

type Forms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
type Entry = Record<Locale, string | Forms>;
type Arguments<S> = S extends `${string}{${infer Name}}${infer Rest}`
    ? Name | Arguments<Rest>
    : never;
type Template<T> = T extends string ? T : T[keyof T];
type Names<E extends Entry> = Arguments<Template<E["en-US"]>>;
type Params<E extends Entry> = { [K in Names<E>]: K extends "count" ? number : string | number };
type Values = Record<string, string | number>;
const slot = /\{([a-zA-Z]\w*)\}/g;

function render(entry: string | Forms | undefined, locale: Locale, values?: Values) {
    const { count } = values ?? {};
    const text =
        typeof entry === "string"
            ? entry
            : entry && typeof count === "number"
              ? (entry[plurals(locale).select(count)] ?? entry.other)
              : undefined;
    if (typeof text !== "string" || !text.trim() || text.includes("\uFFFD")) return;
    if (!values && !/[{}]/.test(text)) return text;
    if (/[{}]/.test(text.replace(slot, ""))) return;
    let valid = true;
    const used = new Set<string>();
    const output = text.replace(slot, (_, name: string) => {
        const value = values && Object.hasOwn(values, name) ? values[name] : undefined;
        if (value === undefined) valid = false;
        used.add(name);
        return typeof value === "number" ? numbers(locale).format(value) : String(value);
    });
    return valid && used.size === Object.keys(values ?? {}).length ? output : undefined;
}

export function messages<const C extends Record<string, Entry>>(catalog: C) {
    function translate<K extends keyof C>(
        key: K,
        ...args: [Names<C[K]>] extends [never] ? [] : [values: Params<C[K]>]
    ): string {
        const entry = catalog[key];
        const locale = getLocale();
        return (
            render(entry?.[locale], locale, args[0]) ??
            render(entry?.[fallback], fallback, args[0]) ??
            "—"
        );
    }
    return Object.assign(translate, { catalog });
}

export function searchTerms(...parts: (string | Record<Locale, string> | undefined)[]) {
    return parts
        .flatMap((part) => {
            if (!part) return [];
            if (typeof part === "string") return [part];
            return Object.values(part).map((text) => text.replace(slot, " "));
        })
        .join(" ");
}

export type LiveText = string | (() => string);

export function readText(text: LiveText) {
    return typeof text === "function" ? text() : text;
}
