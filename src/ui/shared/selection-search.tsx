import type { Choice } from "./selection";

export const choiceDomId = (prefix: string, id: string) => `${prefix}-${encodeURIComponent(id)}`;

export function searchChoices<Value extends string>(
    options: readonly Choice<Value>[],
    query: string,
) {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return options;
    return options.filter((option) => {
        const text = (
            option.keywords ??
            [option.name, option.group?.name, option.description].filter(Boolean).join(" ")
        ).toLowerCase();
        return terms.every((term) => text.includes(term));
    });
}

export function SearchInput({
    id,
    listId,
    prompt,
    query,
    expanded,
    highlighted,
    change,
}: {
    id: string;
    listId: string;
    prompt: string;
    query: string;
    expanded: boolean;
    highlighted: string | undefined;
    change(value: string): void;
}) {
    return (
        <input
            class="dropdown-search"
            type="search"
            role="combobox"
            aria-label={prompt}
            placeholder={prompt}
            autocomplete="off"
            spellcheck={false}
            form={`${id}-popup`}
            aria-expanded={expanded}
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={
                highlighted === undefined ? undefined : choiceDomId(id, highlighted)
            }
            value={query}
            onInput={(event) => change((event.target as HTMLInputElement).value)}
        />
    );
}
