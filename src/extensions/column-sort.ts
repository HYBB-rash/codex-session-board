import { storageIssue } from "../i18n/wire/storage.js";
import { activePlacement } from "./placement.js";
export const columnSortValues = {
    field: ["updated_at", "created_at", "recent_reply_at"],
    direction: ["asc", "desc"],
} as const;

export interface SortPreference {
    field: (typeof columnSortValues.field)[number];
    direction: (typeof columnSortValues.direction)[number];
    version: number;
}

export const defaultColumnSort = {
    field: "updated_at",
    direction: "desc",
    version: 0,
} as const satisfies SortPreference;

export const defaultSessionSort = { ...defaultColumnSort, field: "created_at" } as const;

export function sessionColumnSort(preference: SortPreference = defaultSessionSort): SortPreference {
    return preference.field === "updated_at" ? { ...preference, field: "created_at" } : preference;
}

export function boardColumnSorts(
    sorts: Record<string, SortPreference>,
    recent: Record<string, true> = {},
) {
    return Object.fromEntries(
        Object.entries(sorts)
            .filter(([column]) => activePlacement(column))
            .map(([column, preference]) => [
                column,
                sessionColumnSort(
                    recent[column] ? { ...preference, field: "recent_reply_at" } : preference,
                ),
            ]),
    );
}

export function supportsColumnSort(field: unknown, direction: unknown) {
    return (
        columnSortValues.field.some((value) => value === field) &&
        columnSortValues.direction.some((value) => value === direction)
    );
}

export function nextColumnSort(requested: SortPreference, current: SortPreference | undefined) {
    if (requested.version !== (current?.version ?? defaultColumnSort.version))
        throw new Error(storageIssue.sort);
    return {
        field: requested.field,
        direction: requested.direction,
        version: requested.version + 1,
    };
}
