export const columnSortValues = { field: ["updated_at"], direction: ["asc", "desc"] } as const;
export const todoSortColumn = "todo";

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

export function supportsColumnSort(field: unknown, direction: unknown) {
    return (
        columnSortValues.field.some((value) => value === field) &&
        columnSortValues.direction.some((value) => value === direction)
    );
}

export function nextColumnSort(requested: SortPreference, current: SortPreference | undefined) {
    if (requested.version !== (current?.version ?? defaultColumnSort.version))
        throw new Error("排序已变更，请刷新");
    return {
        field: requested.field,
        direction: requested.direction,
        version: requested.version + 1,
    };
}
